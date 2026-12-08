import express from 'express';
import cors from 'cors';
import { exec, execSync, execFile, execFileSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import open from 'open';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import http from 'http';
import https from 'https';
import dotenv from 'dotenv';
import { runInSandbox } from './src/runtime/sandboxExecutor.js';
import { searchWorkspace } from './src/runtime/workspaceSearch.js';
import { resolveLauncher } from './src/runtime/winLauncher.js';
// [L4] cwd 越界守卫（判据/三态/理由见模块顶部注释）：run 与 /api/local/bash 共用同一份实现。
import { cwdGuard } from './src/runtime/cwdGuard.js';
// 客户端统一管理 Defender 排除项：项目集归客户端所有，后端只发"请处理"这一件事。
import {
  READ_EXCLUSIONS_SCRIPT, isCovered, missingProjects, loadProjects,
  registerProject, buildAddScript, buildElevateScript, parseExclusionsJson,
} from './src/runtime/defenderExclusions.js';
// 端侧多角色开发（GameForge）：与 code 任务同级的本地 Agent 能力。
import { gameForgeManager } from './src/runtime/gameforge/manager.js';
// 角色设定：项目级覆盖（<project>/.gameforge/role-overrides.json），供右侧角色面板查看/编辑。
import {
  RolePack, RolePackError, applyRoleOverrides, loadRoleOverrides, saveRoleOverride,
} from './src/runtime/gameforge/roles.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFENDER_STORE = path.join(__dirname, 'data', 'defender-workspaces.json');

dotenv.config({ path: path.join(__dirname, '.env') });

const app = express();
const PORT = process.env.PORT || process.env.VITE_PORT || 3000;

// ── P2-7 沙箱 OS 级强制（可选, 默认关闭）───────────────────────────────
// 开启后 /api/local/workspace/run 的命令在预创建 Docker 容器内执行（网络/资源/只读挂载隔离）。
// 默认关闭 → 行为与现状完全一致。配置项对应设计文档 docs/architecture/sandbox-os-level-enforcement-design.md §3.3。
const SANDBOX = {
    enabled: process.env.AUTOBOT_SANDBOX === 'true',
    image: process.env.AUTOBOT_SANDBOX_IMAGE || 'autobot-runner:latest',
    containerName: process.env.AUTOBOT_SANDBOX_CONTAINER || '',
    network: process.env.AUTOBOT_SANDBOX_NETWORK || 'none', // 默认禁网
    readOnlyWorkspace: (process.env.AUTOBOT_SANDBOX_RO_WS || 'false') === 'true',
    memory: process.env.AUTOBOT_SANDBOX_MEMORY || '',
    cpu: process.env.AUTOBOT_SANDBOX_CPU || '',
};

const AUTOBOT_MONITOR_ENABLED = process.env.AUTOBOT_MONITOR !== '0' && process.env.AUTOBOT_MONITOR !== 'false';
const AUTOBOT_REPO_ROOT = process.env.AUTOBOT_REPO_ROOT || path.resolve(__dirname, '..');
const AUTOBOT_LOGS_DIR = process.env.AUTOBOT_LOGS_DIR || path.join(AUTOBOT_REPO_ROOT, 'java-backend', 'logs');
const AUTOBOT_MONITOR_STORE = process.env.AUTOBOT_MONITOR_STORE || path.join(__dirname, 'data', 'monitor-issues.json');
const AUTOBOT_MONITOR_CONFIG = process.env.AUTOBOT_MONITOR_CONFIG || path.join(__dirname, 'data', 'monitor-config.json');
let monitorService = null;
let monitorAutoRestart = false;
let monitorConfig = null; // { repoRoot, logsDir, updatedAt }

// Effective config resolution (highest priority wins):
//   1. Environment variables (typically loaded from `.env` by dotenv)
//   2. `monitor-config.json` — treated as a one-time default / fallback
//      for first-time setup. It is NOT auto-rewritten, so paths
//      committed by another developer will not pollute this machine.
//   3. Hardcoded default (<frontend>/..).
//
// `.env` is the recommended per-device source of truth; see `.env.example`.
function loadMonitorConfig() {
  const fromEnvRepo = !!process.env.AUTOBOT_REPO_ROOT;
  const fromEnvLogs = !!process.env.AUTOBOT_LOGS_DIR;
  let fileCfg = null;
  try {
    if (fs.existsSync(AUTOBOT_MONITOR_CONFIG)) {
      fileCfg = JSON.parse(fs.readFileSync(AUTOBOT_MONITOR_CONFIG, 'utf-8'));
    }
  } catch (e) {
    console.error(`[Monitor] failed to load config: ${e.message}`);
  }
  const enabledFromFile = fileCfg && typeof fileCfg.enabled === 'boolean' ? fileCfg.enabled : null;
  monitorConfig = {
    repoRoot: AUTOBOT_REPO_ROOT,
    logsDir: AUTOBOT_LOGS_DIR,
    enabled: enabledFromFile !== null ? enabledFromFile : AUTOBOT_MONITOR_ENABLED,
  };
  const sources = [
    fromEnvRepo ? 'repoRoot=env' : (fileCfg && fileCfg.repoRoot ? 'repoRoot=file' : 'repoRoot=default'),
    fromEnvLogs ? 'logsDir=env' : (fileCfg && fileCfg.logsDir ? 'logsDir=file' : 'logsDir=default'),
  ];
  console.log(`[Monitor] config: ${monitorConfig.repoRoot} logs=${monitorConfig.logsDir} (${sources.join(', ')})`);
}

function saveMonitorConfig(cfg) {
  const dir = path.dirname(AUTOBOT_MONITOR_CONFIG);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = AUTOBOT_MONITOR_CONFIG + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf-8');
  fs.renameSync(tmp, AUTOBOT_MONITOR_CONFIG);
  monitorConfig = cfg;
}

// Increase JSON body limit and add error handling middleware for JSON parsing
app.use(express.json({ limit: '10mb' }));
app.use((err, req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
        console.error('Bad JSON in request:', err.message, req.body);
        return res.status(400).json({ status: 'error', message: 'Invalid JSON body' });
    }
    next();
});

app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cors());

// Add error handling middleware for route matching
app.use((req, res, next) => {
    console.log(`[Local Agent] Received request: ${req.method} ${req.url}`);
    if (req.method === 'POST' && req.url.startsWith('/api/local/')) {
        // Skip serving static files for local API routes
    }
    next();
});

// 1. 本地状态检查接口
app.get('/api/local/status', (req, res) => {
    res.json({ status: 'success', message: 'Local agent is running', version: '1.0.0' });
});

// 2. 本地脚本命令执行接口
app.post('/api/local/execute', (req, res) => {
    const { command, cwd } = req.body;
    if (!command) {
        return res.status(400).json({ status: 'error', message: 'Command is required' });
    }
    
    console.log(`[Local Agent] Executing command: ${command}`);
    exec(command, { cwd: cwd || process.cwd() }, (error, stdout, stderr) => {
        if (error) {
            console.error(`[Local Agent] Command error: ${error.message}`);
            return res.status(500).json({ status: 'error', error: error.message, stderr, stdout });
        }
        res.json({ status: 'success', stdout, stderr });
    });
});

// 2. 本地数据库执行接口
app.post('/api/local/db', async (req, res) => {
    const { type, config, query, operation, table } = req.body;
    if (!type || !config) {
        return res.status(400).json({ status: 'error', message: 'Missing type or config' });
    }

    console.log(`[Local Agent] Executing DB [${type}] operation=${operation || 'run_query'}`);
    console.log(`[Local Agent] DB raw: type=${type} op=${operation} query=${typeof query === 'string' ? query.substring(0, 120) : query}`);
    try {
        if (type === 'mysql') {
            const mysql = await import('mysql2/promise');
            let connection;
            try {
                // Sanitize config: mysql2 crashes on null/undefined values
                const sanitized = {
                    host: config.host || '127.0.0.1',
                    port: config.port || 3306,
                    user: config.user || '',
                    password: config.password || '',
                    database: config.database || '',
                    multipleStatements: true,
                    connectTimeout: 5000
                };
                connection = await mysql.createConnection(sanitized);
                let resultData;
                if (operation === 'list_tables') {
                    const [rows] = await connection.execute('SHOW TABLES', []);
                    resultData = rows;
                } else if (operation === 'describe_table') {
                    const [rows] = await connection.execute(`SHOW FULL COLUMNS FROM \`${table}\``, []);
                    resultData = rows;
                } else {
                    const [rows] = await connection.query(query, []);
                    resultData = rows;
                }
                return res.json({ status: 'success', data: resultData });
            } catch (error) {
                console.error(`[Local Agent] MySQL error:`, error.message, error.stack);
                return res.json({ status: 'error', error: error.message, _stack: error.stack?.split('\n').slice(0, 4).join('\n') });
            } finally {
                if (connection) await connection.end();
            }
        } else if (type === 'postgres') {
            const pg = await import('pg');
            const client = new pg.Client({ ...config, connectionTimeoutMillis: 5000 });
            try {
                await client.connect();
                let resultData;
                if (operation === 'list_tables') {
                    const result = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public'");
                    resultData = result.rows;
                } else if (operation === 'describe_table') {
                    const result = await client.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name=$1", [table]);
                    resultData = result.rows;
                } else {
                    const result = await client.query(query, []);
                    resultData = result.rows;
                }
                return res.json({ status: 'success', data: resultData });
            } catch (error) {
                console.error(`[Local Agent] MySQL error:`, error.message, error.stack);
                return res.json({ status: 'error', error: error.message, _stack: error.stack?.split('\n').slice(0, 4).join('\n') });
            } finally {
                await client.end();
            }
        } else if (type === 'sqlserver') {
            const sqlModule = await import('mssql');
            const sql = sqlModule.default || sqlModule;
            const mssqlConfig = {
                user: config.user,
                password: config.password,
                database: config.database,
                server: config.host || config.server,
                port: parseInt(config.port) || 1433,
                options: { encrypt: true, trustServerCertificate: true },
                connectTimeout: 5000
            };
            try {
                await sql.connect(mssqlConfig);
                let resultData;
                if (operation === 'list_tables') {
                    const result = await sql.query("SELECT TABLE_NAME as table_name FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE'");
                    resultData = result.recordset;
                } else if (operation === 'describe_table') {
                    const result = await sql.query(`SELECT COLUMN_NAME as column_name, DATA_TYPE as data_type FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='${table}'`);
                    resultData = result.recordset;
                } else {
                    const result = await sql.query(query, []);
                    resultData = result.recordset;
                }
                return res.json({ status: 'success', data: resultData });
            } catch (error) {
                console.error(`[Local Agent] MySQL error:`, error.message, error.stack);
                return res.json({ status: 'error', error: error.message, _stack: error.stack?.split('\n').slice(0, 4).join('\n') });
            } finally {
                await sql.close();
            }
        } else {
            return res.status(400).json({ status: 'error', message: `Unsupported DB type: ${type}` });
        }
    } catch (error) {
        console.error(`[Local Agent] DB error: ${error.message}`);
        res.status(500).json({ status: 'error', error: error.message });
    }
});

// 3. 本地数据库测试连接接口
app.post('/api/local/db/test', async (req, res) => {
    const { type, config } = req.body;
    if (!type || !config) {
        return res.status(400).json({ status: 'error', message: 'Missing type or config' });
    }

    console.log(`[Local Agent] Testing DB connection [${type}] host=${config.host}:${config.port}`);
    try {
        if (type === 'mysql') {
            const mysql = await import('mysql2/promise');
            let connection;
            try {
                const sanitized = {
                    host: config.host || '127.0.0.1',
                    port: config.port || 3306,
                    user: config.user || '',
                    password: config.password || '',
                    database: config.database || '',
                    connectTimeout: 5000
                };
                connection = await mysql.createConnection(sanitized);
                await connection.ping();
                return res.json({ status: 'success', message: 'Connection successful' });
            } catch (error) {
                console.error(`[Local Agent] MySQL test failed: ${error.message}`);
                return res.json({ status: 'error', message: error.message });
            } finally {
                if (connection) await connection.end().catch(() => {});
            }
        } else if (type === 'postgres') {
            const pg = await import('pg');
            const client = new pg.Client({
                ...config,
                host: config.host || '127.0.0.1',
                port: config.port || 5432,
                connectionTimeoutMillis: 5000
            });
            try {
                await client.connect();
                await client.query('SELECT 1');
                return res.json({ status: 'success', message: 'Connection successful' });
            } catch (error) {
                console.error(`[Local Agent] PG test failed: ${error.message}`);
                return res.json({ status: 'error', message: error.message });
            } finally {
                await client.end().catch(() => {});
            }
        } else if (type === 'sqlserver') {
            const sqlModule = await import('mssql');
            const sql = sqlModule.default || sqlModule;
            const mssqlConfig = {
                user: config.user || '',
                password: config.password || '',
                database: config.database || '',
                server: config.host || '127.0.0.1',
                port: parseInt(config.port) || 1433,
                options: { encrypt: true, trustServerCertificate: true },
                connectTimeout: 5000
            };
            try {
                await sql.connect(mssqlConfig);
                return res.json({ status: 'success', message: 'Connection successful' });
            } catch (error) {
                console.error(`[Local Agent] MSSQL test failed: ${error.message}`);
                return res.json({ status: 'error', message: error.message });
            } finally {
                await sql.close().catch(() => {});
            }
        } else {
            return res.status(400).json({ status: 'error', message: `Unsupported DB type: ${type}` });
        }
    } catch (error) {
        console.error(`[Local Agent] DB Test error: ${error.message}`);
        res.status(500).json({ status: 'error', message: error.message });
    }
});

// 4. 本地更新接口
app.post('/api/local/update', async (req, res) => {
    // Check if the body was successfully parsed
    if (!req.body || Object.keys(req.body).length === 0) {
        console.error(`[Local Agent] Empty or invalid body received. Headers:`, req.headers);
        return res.status(400).json({ status: 'error', message: 'Missing or invalid request body' });
    }
    
    const { downloadUrl } = req.body;
    if (!downloadUrl) {
        return res.status(400).json({ status: 'error', message: 'Missing downloadUrl' });
    }

    try {
        console.log(`[Local Agent] Downloading update from ${downloadUrl}`);
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'autobot-update-'));
        const zipPath = path.join(tempDir, 'update.zip');
        const extractDir = path.join(tempDir, 'extract');
        fs.mkdirSync(extractDir);

        // Download zip
        const getModule = downloadUrl.startsWith('https') ? https : http;
        await new Promise((resolve, reject) => {
            getModule.get(downloadUrl, (response) => {
                if (response.statusCode !== 200) {
                    return reject(new Error(`Failed to download, status code: ${response.statusCode}`));
                }
                const file = fs.createWriteStream(zipPath);
                response.pipe(file);
                file.on('finish', () => {
                    file.close();
                    resolve();
                });
            }).on('error', reject);
        });

        console.log(`[Local Agent] Extracting update to ${extractDir}`);
        if (os.platform() === 'win32') {
            execSync(`powershell -Command "Expand-Archive -Path '${zipPath}' -DestinationPath '${extractDir}' -Force"`);
        } else {
            execSync(`unzip -o "${zipPath}" -d "${extractDir}"`);
        }

        console.log(`[Local Agent] Replacing dist folder`);
        const distPath = path.join(__dirname, 'dist');
        const backupPath = path.join(__dirname, 'dist_backup_' + Date.now());
        
        if (fs.existsSync(distPath)) {
            try {
                fs.renameSync(distPath, backupPath);
            } catch (error) {
                // Fallback for EXDEV
                fs.cpSync(distPath, backupPath, { recursive: true });
                fs.rmSync(distPath, { recursive: true, force: true });
            }
        }

        // Move extracted contents to dist
        const extractedItems = fs.readdirSync(extractDir);
        let sourceDist = extractDir;
        if (extractedItems.includes('dist')) {
            sourceDist = path.join(extractDir, 'dist');
        } else if (extractedItems.includes('index.html')) {
            sourceDist = extractDir;
        }
        
        try {
            fs.renameSync(sourceDist, distPath);
        } catch (error) {
            fs.cpSync(sourceDist, distPath, { recursive: true });
        }

        // Cleanup
        try {
            if (fs.existsSync(backupPath)) fs.rmSync(backupPath, { recursive: true, force: true });
            fs.rmSync(tempDir, { recursive: true, force: true });
        } catch (cleanupError) {
            console.warn(`[Local Agent] Cleanup warning: ${cleanupError.message}`);
        }

        console.log(`[Local Agent] Update successful`);
        return res.status(200).json({ status: 'success', message: 'Update applied successfully' });

    } catch (error) {
        console.error(`[Local Agent] Update failed: ${error.message}`);
        return res.status(500).json({ status: 'error', message: error.message });
    }
});

const DEFAULT_WORKSPACE_SKIP_DIRS = new Set([
    '.git', 'node_modules', '.worktrees', '.claude', '.deepseek',
    'target', 'dist', 'build', '__pycache__', '.next', '.idea', '.vscode',
    'venv', '.venv', '.npm', '.yarn', '.pnpm-store', 'coverage', 'out'
]);

function createExtSet(extensions) {
    return new Set((extensions || '').split(',').map(s => s.trim()).filter(Boolean));
}

function shouldIncludeWorkspaceFile(fileName, extSet) {
    const ext = path.extname(fileName);
    return extSet.size === 0 || extSet.has(ext) || fileName === 'Dockerfile' || fileName === 'pom.xml';
}

function scanWorkspaceEntries(rootPath, options = {}) {
    const {
        maxDepth = 4,
        maxEntries = 5000,
        extensions = '',
        excludeDirs = []
    } = options;

    const extSet = createExtSet(extensions);
    const skipDirs = new Set([...DEFAULT_WORKSPACE_SKIP_DIRS, ...excludeDirs]);
    const rootResolved = path.resolve(rootPath);
    const entries = [];
    let truncated = false;

    const pushEntry = (entry) => {
        if (entries.length >= maxEntries) {
            truncated = true;
            return false;
        }
        entries.push(entry);
        return true;
    };

    const walk = (currentPath, depth) => {
        if (depth > maxDepth || truncated) return;
        const items = fs.readdirSync(currentPath, { withFileTypes: true });
        items.sort((a, b) => {
            if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
            return a.name.localeCompare(b.name);
        });

        for (const item of items) {
            if (truncated) break;
            if (skipDirs.has(item.name) || item.name.startsWith('.')) continue;
            const fullPath = path.join(currentPath, item.name);
            const relative = path.relative(rootResolved, fullPath).replace(/\\/g, '/');
            if (!relative) continue;

            const parent = path.dirname(relative).replace(/\\/g, '/');
            const normalizedParent = parent === '.' ? '' : parent;
            if (item.isDirectory()) {
                if (!pushEntry({
                    path: relative,
                    type: 'dir',
                    ext: '',
                    depth,
                    parent: normalizedParent
                })) {
                    break;
                }
                walk(fullPath, depth + 1);
            } else if (item.isFile() && shouldIncludeWorkspaceFile(item.name, extSet)) {
                if (!pushEntry({
                    path: relative,
                    type: 'file',
                    ext: path.extname(item.name),
                    depth,
                    parent: normalizedParent
                })) {
                    break;
                }
            }
        }
    };

    walk(rootResolved, 0);
    return { root: rootResolved, entries, truncated };
}

function splitFileLines(content) {
    return content.split(/\r?\n/);
}

function lineWindow(lines, startLine, endLine) {
    const safeStart = Math.max(1, Number.isFinite(startLine) ? startLine : 1);
    const safeEnd = Math.max(safeStart, Number.isFinite(endLine) ? endLine : lines.length);
    return lines.slice(safeStart - 1, safeEnd).join('\n');
}

function detectReadLanguage(filePath) {
    const ext = path.extname(filePath || '').toLowerCase();
    const mapping = {
        '.java': 'java',
        '.js': 'javascript',
        '.jsx': 'javascript',
        '.ts': 'typescript',
        '.tsx': 'typescript',
        '.py': 'python',
        '.sql': 'sql',
        '.xml': 'xml',
        '.json': 'json',
        '.yml': 'yaml',
        '.yaml': 'yaml',
        '.md': 'markdown',
        '.properties': 'properties',
        '.sh': 'shell'
    };
    return mapping[ext] || 'text';
}

function normalizeBackendHost(rawHost) {
    const host = (rawHost || process.env.VITE_BACKEND_HOST || process.env.BACKEND_HOST || '127.0.0.1:8000').trim()
    if (!host) return 'http://127.0.0.1:8000'
    if (host.startsWith('http://') || host.startsWith('https://')) {
        return host.replace(/\/$/, '')
    }
    return `http://${host.replace(/\/$/, '')}`
}

function getBackendApiBaseUrl(rawHost) {
    return `${normalizeBackendHost(rawHost)}/api`
}

async function requestJavaAstSummary(filePath, content, backendHost, startLine, endLine) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 4000)
    try {
        const response = await fetch(`${getBackendApiBaseUrl(backendHost)}/code/ast/java/extract`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                path: filePath,
                content,
                startLine,
                endLine
            }),
            signal: controller.signal
        })
        if (!response.ok) {
            const detail = await response.text()
            throw new Error(detail || `HTTP ${response.status}`)
        }
        const payload = await response.json()
        if (payload?.astStatus !== 'ok') {
            throw new Error(payload?.error || payload?.astStatus || 'AST parse failed')
        }
        return payload
    } finally {
        clearTimeout(timeout)
    }
}

function mergeAstSummary(baseEnvelope, astSummary) {
    if (!astSummary || astSummary.parserMode !== 'ast') return baseEnvelope
    return {
        ...baseEnvelope,
        parserMode: 'ast',
        parserLanguage: astSummary.parserLanguage || 'java',
        importPaths: Array.isArray(astSummary.importPaths) ? astSummary.importPaths : [],
        imports: Array.isArray(astSummary.imports) && astSummary.imports.length ? astSummary.imports : baseEnvelope.imports,
        symbols: Array.isArray(astSummary.symbols) && astSummary.symbols.length ? astSummary.symbols : baseEnvelope.symbols,
        callRefs: Array.isArray(astSummary.callRefs) && astSummary.callRefs.length ? astSummary.callRefs : baseEnvelope.callRefs,
        anchors: Array.isArray(astSummary.anchors) && astSummary.anchors.length ? astSummary.anchors : baseEnvelope.anchors,
        symbolCalls: Array.isArray(astSummary.symbolCalls) && astSummary.symbolCalls.length ? astSummary.symbolCalls : baseEnvelope.symbolCalls
    }
}

function extractReadImports(content, language) {
    const results = new Set();
    const patterns = [];
    if (language === 'java') {
        patterns.push(/import\s+([\w.]+);/g);
    }
    if (language === 'javascript' || language === 'typescript') {
        patterns.push(/import\s+.+?\s+from\s+['"]([^'"]+)['"]/g);
        patterns.push(/require\(\s*['"]([^'"]+)['"]\s*\)/g);
    }
    if (language === 'python') {
        patterns.push(/^\s*from\s+([\w.]+)\s+import\s+/gm);
        patterns.push(/^\s*import\s+([\w.]+)/gm);
    }
    for (const pattern of patterns) {
        let match;
        while ((match = pattern.exec(content)) !== null) {
            if (match[1]) results.add(match[1].trim());
            if (results.size >= 40) return Array.from(results);
        }
    }
    return Array.from(results);
}

function extractReadSymbols(content, language) {
    const results = new Set();
    const patterns = {
        java: [
            /\b(class|interface|enum|record)\s+([A-Za-z_]\w*)/g,
            /\b(?:public|protected|private)?\s*(?:static\s+)?(?:final\s+)?[\w<>\[\], ?]+\s+([A-Za-z_]\w*)\s*\(/g
        ],
        javascript: [
            /\b(function|class)\s+([A-Za-z_]\w*)/g,
            /\bconst\s+([A-Za-z_]\w*)\s*=\s*(?:async\s*)?\(/g,
            /\bexport\s+(?:default\s+)?function\s+([A-Za-z_]\w*)/g
        ],
        typescript: [
            /\b(function|class|interface|type|enum)\s+([A-Za-z_]\w*)/g,
            /\bconst\s+([A-Za-z_]\w*)\s*=\s*(?:async\s*)?\(/g,
            /\bexport\s+(?:default\s+)?function\s+([A-Za-z_]\w*)/g
        ],
        python: [
            /^\s*(class|def)\s+([A-Za-z_]\w*)/gm
        ]
    };
    const active = patterns[language] || [];
    for (const pattern of active) {
        let match;
        while ((match = pattern.exec(content)) !== null) {
            const symbol = (match[2] || match[1] || '').trim();
            if (symbol) results.add(symbol);
            if (results.size >= 40) return Array.from(results);
        }
    }
    return Array.from(results);
}

function extractReadCallRefs(content, language) {
    const results = new Set();
    const patterns = {
        java: /\b([A-Za-z_]\w*)\s*\(/g,
        javascript: /\b([A-Za-z_]\w*)\s*\(/g,
        typescript: /\b([A-Za-z_]\w*)\s*\(/g,
        python: /\b([A-Za-z_]\w*)\s*\(/g
    };
    const ignored = new Set([
        'if', 'for', 'while', 'switch', 'catch', 'return', 'throw', 'new', 'super', 'this',
        'function', 'class', 'def', 'print', 'console', 'typeof', 'await'
    ]);
    const pattern = patterns[language];
    if (!pattern) return [];
    let match;
    while ((match = pattern.exec(content)) !== null) {
        const ref = (match[1] || '').trim();
        if (!ref || ignored.has(ref)) continue;
        results.add(ref);
        if (results.size >= 80) break;
    }
    return Array.from(results);
}

function extractReadAnchors(lines, language) {
    const anchors = [];
    const patterns = {
        java: [
            { kind: 'class', regex: /\bclass\s+([A-Za-z_]\w*)/ },
            { kind: 'interface', regex: /\binterface\s+([A-Za-z_]\w*)/ },
            { kind: 'enum', regex: /\benum\s+([A-Za-z_]\w*)/ },
            { kind: 'record', regex: /\brecord\s+([A-Za-z_]\w*)/ },
            { kind: 'method', regex: /\b(?:public|protected|private)?\s*(?:static\s+)?(?:final\s+)?[\w<>\[\], ?]+\s+([A-Za-z_]\w*)\s*\(/ }
        ],
        javascript: [
            { kind: 'class', regex: /\bclass\s+([A-Za-z_]\w*)/ },
            { kind: 'function', regex: /\bfunction\s+([A-Za-z_]\w*)/ },
            { kind: 'function', regex: /\bconst\s+([A-Za-z_]\w*)\s*=\s*(?:async\s*)?\(/ },
            { kind: 'function', regex: /\bexport\s+(?:default\s+)?function\s+([A-Za-z_]\w*)/ }
        ],
        typescript: [
            { kind: 'class', regex: /\bclass\s+([A-Za-z_]\w*)/ },
            { kind: 'interface', regex: /\binterface\s+([A-Za-z_]\w*)/ },
            { kind: 'type', regex: /\btype\s+([A-Za-z_]\w*)/ },
            { kind: 'enum', regex: /\benum\s+([A-Za-z_]\w*)/ },
            { kind: 'function', regex: /\bfunction\s+([A-Za-z_]\w*)/ },
            { kind: 'function', regex: /\bconst\s+([A-Za-z_]\w*)\s*=\s*(?:async\s*)?\(/ },
            { kind: 'function', regex: /\bexport\s+(?:default\s+)?function\s+([A-Za-z_]\w*)/ }
        ],
        python: [
            { kind: 'class', regex: /^\s*class\s+([A-Za-z_]\w*)/ },
            { kind: 'function', regex: /^\s*def\s+([A-Za-z_]\w*)/ }
        ]
    };
    const matchers = patterns[language];
    if (!matchers) return anchors;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        for (const matcher of matchers) {
            const match = line.match(matcher.regex);
            if (!match) continue;
            const name = (match[1] || '').trim();
            if (!name) continue;
            anchors.push({ name, line: i + 1, kind: matcher.kind });
            break;
        }
        if (anchors.length >= 40) break;
    }
    return anchors;
}

function getLineIndent(line) {
    let indent = 0;
    for (const ch of line || '') {
        if (ch === ' ') indent += 1
        else if (ch === '\t') indent += 4
        else break
    }
    return indent
}

function isBlankOrCommentLine(line, language) {
    const trimmed = (line || '').trim()
    if (!trimmed) return true
    if (language === 'python') return trimmed.startsWith('#')
    return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('*/')
}

function findBraceScopedEndLine(lines, startLine, maxEndLine) {
    let depth = 0
    let seenOpeningBrace = false
    const safeStart = Math.max(1, startLine)
    const safeMax = Math.max(safeStart, maxEndLine)
    for (let lineNumber = safeStart; lineNumber <= safeMax; lineNumber++) {
        const line = lines[lineNumber - 1] || ''
        for (const ch of line) {
            if (ch === '{') {
                depth += 1
                seenOpeningBrace = true
            } else if (ch === '}' && seenOpeningBrace) {
                depth -= 1
                if (depth <= 0) return lineNumber
            }
        }
    }
    return safeMax
}

function findPythonScopedEndLine(lines, startLine, maxEndLine) {
    const safeStart = Math.max(1, startLine)
    const safeMax = Math.max(safeStart, maxEndLine)
    const baseIndent = getLineIndent(lines[safeStart - 1] || '')
    let bodyStarted = false
    let bodyIndent = baseIndent + 1
    for (let lineNumber = safeStart + 1; lineNumber <= safeMax; lineNumber++) {
        const line = lines[lineNumber - 1] || ''
        if (isBlankOrCommentLine(line, 'python')) {
            continue
        }
        const indent = getLineIndent(line)
        if (!bodyStarted) {
            if (indent > baseIndent) {
                bodyStarted = true
                bodyIndent = indent
                continue
            }
            return Math.max(safeStart, lineNumber - 1)
        }
        if (indent < bodyIndent || indent <= baseIndent) {
            return Math.max(safeStart, lineNumber - 1)
        }
    }
    return safeMax
}

function refineSymbolEndLine(lines, language, startLine, nextAnchorLine) {
    const maxEndLine = nextAnchorLine ? Math.max(startLine, nextAnchorLine - 1) : lines.length
    if (language === 'python') {
        return findPythonScopedEndLine(lines, startLine, maxEndLine)
    }
    if (language === 'java' || language === 'javascript' || language === 'typescript') {
        return findBraceScopedEndLine(lines, startLine, maxEndLine)
    }
    return maxEndLine
}

function isTypeLikeSymbolKind(kind) {
    return ['class', 'interface', 'enum', 'record', 'type'].includes((kind || '').toLowerCase())
}

function buildSymbolKey(segment) {
    const enclosingClass = segment.enclosingClass || ''
    const kind = (segment.kind || 'symbol').toLowerCase()
    return `${enclosingClass}::${kind}:${segment.name}@${segment.startLine}-${segment.endLine}`
}

function buildSymbolSegments(lines, language) {
    const anchors = extractReadAnchors(lines, language);
    const segments = [];
    for (let i = 0; i < anchors.length; i++) {
        const current = anchors[i];
        const next = anchors[i + 1];
        const startLine = current.line;
        const endLine = refineSymbolEndLine(lines, language, startLine, next ? next.line : 0);
        segments.push({
            name: current.name,
            line: current.line,
            kind: current.kind || 'symbol',
            startLine,
            endLine,
            content: lineWindow(lines, startLine, endLine)
        });
    }
    const scopeStack = [];
    for (const segment of segments) {
        while (scopeStack.length > 0 && scopeStack[scopeStack.length - 1].endLine < segment.line) {
            scopeStack.pop()
        }
        segment.enclosingClass = scopeStack.length > 0 ? scopeStack[scopeStack.length - 1].name : ''
        segment.symbolKey = buildSymbolKey(segment)
        if (isTypeLikeSymbolKind(segment.kind)) {
            scopeStack.push(segment)
        }
    }
    return segments;
}

function extractReadSymbolCalls(lines, language, segments) {
    const sourceSegments = Array.isArray(segments) ? segments : buildSymbolSegments(lines, language);
    return sourceSegments
        .slice(0, 30)
        .map(segment => ({
            sourceSymbol: segment.name,
            sourceKind: segment.kind,
            sourceKey: segment.symbolKey,
            sourceEnclosingClass: segment.enclosingClass || '',
            line: segment.line,
            startLine: segment.startLine,
            endLine: segment.endLine,
            callRefs: extractReadCallRefs(segment.content, language).slice(0, 40)
        }))
        .filter(entry => entry.sourceSymbol && entry.callRefs.length > 0);
}

function serializeAnchorSegments(segments) {
    return segments
        .slice(0, 40)
        .map(segment => ({
            name: segment.name,
            line: segment.line,
            startLine: segment.startLine,
            endLine: segment.endLine,
            kind: segment.kind,
            enclosingClass: segment.enclosingClass || '',
            symbolKey: segment.symbolKey
        }));
}

function buildCompactReadEnvelope(filePath, content, size) {
    const lines = splitFileLines(content);
    const language = detectReadLanguage(filePath);
    const segments = buildSymbolSegments(lines, language);
    const headCount = Math.min(lines.length, 120);
    const tailStart = Math.max(headCount + 1, lines.length - 79);
    const tail = tailStart <= lines.length ? lineWindow(lines, tailStart, lines.length) : '';
    return {
        format: 'code_read_v2',
        mode: 'compact',
        path: filePath,
        language,
        size,
        lineCount: lines.length,
        truncated: true,
        imports: extractReadImports(content, language),
        symbols: extractReadSymbols(content, language),
        callRefs: extractReadCallRefs(content, language),
        anchors: serializeAnchorSegments(segments),
        symbolCalls: extractReadSymbolCalls(lines, language, segments),
        headStartLine: 1,
        headEndLine: headCount,
        head: lineWindow(lines, 1, headCount),
        tailStartLine: tail ? tailStart : 0,
        tailEndLine: tail ? lines.length : 0,
        tail
    };
}

async function buildCompactReadEnvelopeWithAst(filePath, content, size, backendHost) {
    const envelope = buildCompactReadEnvelope(filePath, content, size)
    if (detectReadLanguage(filePath) !== 'java') return envelope
    try {
        const astSummary = await requestJavaAstSummary(filePath, content, backendHost)
        return mergeAstSummary(envelope, astSummary)
    } catch (e) {
        console.warn(`[Local Agent] Java AST compact fallback for ${filePath}: ${e.message}`)
        return envelope
    }
}

function buildFocusedReadEnvelope(filePath, content, size, startLine, endLine) {
    const lines = splitFileLines(content);
    const language = detectReadLanguage(filePath);
    const safeStart = Math.max(1, Number.isFinite(startLine) ? startLine : 1);
    const safeEnd = Math.min(lines.length, Math.max(safeStart, Number.isFinite(endLine) ? endLine : safeStart + 199));
    const focusedContent = lineWindow(lines, safeStart, safeEnd);
    const focusedLines = splitFileLines(focusedContent);
    const focusedSegments = buildSymbolSegments(focusedLines, language);
    return {
        format: 'code_read_v2',
        mode: 'focused',
        path: filePath,
        language,
        size,
        lineCount: lines.length,
        startLine: safeStart,
        endLine: safeEnd,
        content: focusedContent,
        symbols: extractReadSymbols(focusedContent, language),
        callRefs: extractReadCallRefs(focusedContent, language),
        anchors: serializeAnchorSegments(focusedSegments).map(anchor => ({
            ...anchor,
            line: anchor.line + safeStart - 1,
            startLine: anchor.startLine + safeStart - 1,
            endLine: anchor.endLine + safeStart - 1,
            symbolKey: `${anchor.enclosingClass || ''}::${anchor.kind}:${anchor.name}@${anchor.startLine + safeStart - 1}-${anchor.endLine + safeStart - 1}`
        })),
        symbolCalls: extractReadSymbolCalls(focusedLines, language, focusedSegments).map(entry => ({
            ...entry,
            line: entry.line + safeStart - 1,
            startLine: entry.startLine + safeStart - 1,
            endLine: entry.endLine + safeStart - 1,
            sourceKey: `${entry.sourceEnclosingClass || ''}::${entry.sourceKind}:${entry.sourceSymbol}@${entry.startLine + safeStart - 1}-${entry.endLine + safeStart - 1}`
        }))
    };
}

async function buildFocusedReadEnvelopeWithAst(filePath, content, size, startLine, endLine, backendHost) {
    const envelope = buildFocusedReadEnvelope(filePath, content, size, startLine, endLine)
    if (detectReadLanguage(filePath) !== 'java') return envelope
    try {
        const astSummary = await requestJavaAstSummary(filePath, content, backendHost, envelope.startLine, envelope.endLine)
        return mergeAstSummary(envelope, astSummary)
    } catch (e) {
        console.warn(`[Local Agent] Java AST focused fallback for ${filePath}: ${e.message}`)
        return envelope
    }
}

function enumerateWindowsDrives() {
    const drives = [];
    const seenDrives = new Set();

    const addDrive = (driveRoot) => {
        if (!driveRoot || typeof driveRoot !== 'string') return;
        const normalized = driveRoot.trim().replace(/\//g, '\\');
        const match = normalized.match(/^([A-Za-z]):\\?$/);
        if (!match) return;
        const letter = match[1].toUpperCase();
        if (seenDrives.has(letter)) return;
        seenDrives.add(letter);
        drives.push({ name: letter, root: `${letter}:\\`, type: 'disk' });
    };

    try {
        const fsutilResult = execSync('fsutil fsinfo drives', { encoding: 'utf8' });
        const driveMatches = fsutilResult.replace(/\r?\n/g, ' ').match(/[A-Za-z]:\\/g) || [];
        for (const drive of driveMatches) {
            addDrive(drive);
        }
    } catch (e) {
        console.error('[Workspace] fsutil drive listing failed:', e.message);
    }

    try {
        const psScript = 'Get-CimInstance Win32_LogicalDisk | Select-Object -ExpandProperty DeviceID | ConvertTo-Json';
        const psResult = execSync(`powershell -NoProfile -Command "${psScript}"`, {
            encoding: 'utf8',
            maxBuffer: 10 * 1024 * 1024,
            timeout: 5000
        });
        if (psResult && psResult.trim()) {
            const parsed = JSON.parse(psResult.trim());
            const driveArray = Array.isArray(parsed) ? parsed : [parsed];
            for (const deviceId of driveArray) {
                addDrive(deviceId);
            }
        }
    } catch (e) {
        console.error('[Workspace] PowerShell CIM drive listing failed:', e.message);
    }

    try {
        for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
            const root = `${letter}:\\`;
            if (fs.existsSync(root)) {
                addDrive(root);
            }
        }
    } catch (e) {
        console.error('[Workspace] fs.existsSync drive probing failed:', e.message);
    }

    if (drives.length === 0) {
        drives.push({ name: 'C', root: 'C:\\', type: 'disk' });
    }
    return drives.sort((a, b) => a.name.localeCompare(b.name));
}

// 5. Local workspace file operations — read local filesystem
app.post('/api/local/workspace/list', (req, res) => {
    const { path: dirPath, extensions } = req.body;
    if (!dirPath) return res.status(400).json({ error: 'path is required' });

    try {
        const SKIP_DIRS = new Set(['.git', 'node_modules', '.worktrees', '.claude', '.deepseek', 'target', 'dist', 'build', '__pycache__', '.next']);
        const result = [];
        const extSet = new Set((extensions || '').split(',').filter(Boolean));

        // Single-level: only return direct children of dirPath, no recursion
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const entry of entries) {
            if (SKIP_DIRS.has(entry.name)) continue;
            const fullPath = path.join(dirPath, entry.name);
            if (entry.isDirectory()) {
                result.push({ path: entry.name, absolute: fullPath, isFile: false, size: 0 });
            } else if (entry.isFile()) {
                const ext = path.extname(entry.name);
                if (extSet.size === 0 || extSet.has(ext)) {
                    try {
                        result.push({ path: entry.name, absolute: fullPath, isFile: true, size: fs.statSync(fullPath).size });
                    } catch (e) {}
                }
            }
        }
        result.sort((a, b) => {
            if (a.isFile !== b.isFile) return a.isFile ? 1 : -1;
            return a.path.localeCompare(b.path);
        });
        res.json({ root: dirPath, count: result.length, files: result });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/workspace/read', async (req, res) => {
    const { path: filePath, mode = 'full', startLine, endLine, backendHost } = req.body;
    if (!filePath) return res.status(400).json({ error: 'path is required' });
    try {
        const content = fs.readFileSync(filePath, 'utf-8');
        const size = fs.statSync(filePath).size;
        if (size > 500_000) return res.status(400).json({ error: 'File too large: ' + size });
        if (mode === 'compact') {
            return res.json(await buildCompactReadEnvelopeWithAst(filePath, content, size, backendHost));
        }
        if (mode === 'focused') {
            return res.json(await buildFocusedReadEnvelopeWithAst(
                filePath,
                content,
                size,
                Number(startLine),
                Number(endLine),
                backendHost
            ));
        }
        res.json({ path: filePath, content, size, format: 'code_read_v2', mode: 'full' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ── Git diff (真实 git diff, 相对 HEAD) ───────────────────────────────
// 供前端"查看代码/git diff"使用: 在目标文件所在仓库根执行
//   git diff <base> -- <path>   (path 省略 = 整个仓库)
// 返回统一 diff 文本 + 仓库根 + 退出码。execFile argv-only (无 shell),
// 与 workspace/run 相同的安全边界。非 git 仓库返回 diff="" + repoRoot=null。
app.post('/api/local/workspace/git_diff', (req, res) => {
    const { path: target, base = 'HEAD', scope = 'file' } = req.body || {};
    if (!target) return res.status(400).json({ error: 'path is required' });
    try {
        const targetPath = path.resolve(String(target));
        if (!fs.existsSync(targetPath)) {
            return res.status(404).json({ error: 'path not found: ' + targetPath });
        }

        // 向上找 .git, 定位仓库根
        let repoRoot = null;
        let cursor = fs.statSync(targetPath).isDirectory() ? targetPath : path.dirname(targetPath);
        for (;;) {
            if (fs.existsSync(path.join(cursor, '.git'))) { repoRoot = cursor; break; }
            const parent = path.dirname(cursor);
            if (parent === cursor) break;
            cursor = parent;
        }
        if (!repoRoot) {
            return res.json({ diff: '', repoRoot: null, exit_code: 0, message: 'not a git repo' });
        }

        const baseArg = String(base || 'HEAD');
        // scope=file → 只 diff 该路径; scope=repo → diff 整个仓库
        const gitArgs = ['diff', baseArg];
        if (scope === 'file') {
            // 目标若是目录, 退化为该目录内改动
            const rel = path.relative(repoRoot, targetPath);
            gitArgs.push('--', rel.replace(/\\/g, '/'));
        }

        console.log(`[Local Agent] git_diff: git ${gitArgs.join(' ')} (repo=${repoRoot})`);
        // [L1] git 在 Windows 上通常是 .exe，但也存在 .cmd 包装（Git for Windows 的部分安装形态）。
        //   统一经 resolveLauncher，避免"能跑的机器能跑、不能跑的机器无声失败"这种分叉。
        const gitLauncher = resolveLauncher('git', { cwd: repoRoot });
        if (gitLauncher.mode === 'refuse' || gitLauncher.notFound) {
            return res.json({ diff: '', repoRoot, exit_code: 127, stderr: String(gitLauncher.reason || 'git 不可用') });
        }
        execFile(gitLauncher.file, [...gitLauncher.args, ...gitArgs], {
            cwd: repoRoot,
            timeout: 30_000,
            maxBuffer: 8 * 1024 * 1024,
            windowsHide: true,
        }, (error, stdout, stderr) => {
            const exitCode = error && typeof error.code === 'number' ? error.code : (error ? 1 : 0);
            if (error && !stdout) {
                // 非 git 仓库 / git 不可用 → 返回空 diff 而非 500, 前端友好降级
                return res.json({ diff: '', repoRoot, exit_code: exitCode, stderr: String(stderr || '') });
            }
            res.json({ diff: String(stdout || ''), repoRoot, exit_code: exitCode });
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/workspace/scan', (req, res) => {
    const { path: rootPath, maxDepth = 4, extensions } = req.body;
    if (!rootPath) return res.status(400).json({ error: 'path is required' });

    try {
        const scanned = scanWorkspaceEntries(rootPath, { maxDepth, maxEntries: 5000, extensions });
        const flattened = scanned.entries.map(entry => entry.type === 'dir' ? `${entry.path}/` : entry.path);
        res.json({
            root: scanned.root,
            count: flattened.length,
            entries: flattened,
            truncated: scanned.truncated
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ── 本地工作区搜索 (F37② 搜索发现通道) ────────────────────────────────
// 与 scan/read 同族: 后端在工作区**不在本机**时(它看不到磁盘)通过这里让本地代理搜。
// 对应 agent 输出的两条指令:
//   __FIND__:<glob>            → { mode: 'glob', pattern }
//   __GREP__:<正则>[|<glob>]   → { mode: 'grep', pattern, globs: [glob] }
// **只回路径**(grep 只回 path:line, 绝不回内容行), 命中数/文件数/深度/单文件大小全部有界。
// 非法正则回 400(后端据此回一条"换写法"的提示), 不做静默改写。
app.post('/api/local/workspace/search', (req, res) => {
    const { path: rootPath, mode = 'glob', pattern = '', globs = [], maxResults } = req.body || {};
    if (!rootPath) return res.status(400).json({ error: 'path is required' });
    if (!fs.existsSync(rootPath)) return res.status(500).json({ error: 'path not found: ' + rootPath });
    try {
        const found = searchWorkspace(rootPath, { mode, pattern, globs, maxResults });
        console.log(`[Local Agent] search ${found.mode}: pattern=${JSON.stringify(found.pattern)}`
            + ` paths=${found.paths.length} hits=${found.hits.length} files=${found.files_scanned}`
            + `${found.truncated ? ' (truncated)' : ''}`);
        res.json(found);
    } catch (e) {
        if (e instanceof SyntaxError) {
            return res.status(400).json({ error: 'invalid regex (JS RegExp): ' + e.message });
        }
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/workspace/tree', (req, res) => {
    const { path: rootPath, maxDepth = 12, maxEntries = 30000, extensions, excludeDirs } = req.body;

    try {
        const scanned = scanWorkspaceEntries(rootPath, {
            maxDepth,
            maxEntries,
            extensions,
            excludeDirs: Array.isArray(excludeDirs) ? excludeDirs : []
        });
        res.json({
            root: scanned.root,
            scannedAt: new Date().toISOString(),
            truncated: scanned.truncated,
            entryCount: scanned.entries.length,
            entries: scanned.entries
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/workspace/browse', (req, res) => {
    const { path: dirPath } = req.body;
    const isWindows = os.platform() === 'win32';

    if (!dirPath) {
        const home = os.homedir();
        if (isWindows) {
            const drives = enumerateWindowsDrives();

            const entries = [{ name: '..', path: path.dirname(home), isDir: true }];
            for (const dl of drives) {
                const drivePath = dl.root || (dl.name + ':\\');
                entries.push({ name: dl.name + ':', path: drivePath, isDir: true });
            }
            return res.json({ path: home, entries: entries.slice(0, 50) });
        } else {
            // On macOS/Linux, list root directories
            const entries = [{ name: '..', path: path.dirname(home), isDir: true }];
            const rootDirs = fs.readdirSync('/').filter(d => {
                try { return fs.statSync('/' + d).isDirectory(); } catch (e) { return false; }
            });
            for (const d of rootDirs) entries.push({ name: d, path: '/' + d, isDir: true });
            return res.json({ path: '/', entries });
        }
    }
    try {
        const entries = [];
        const parent = path.dirname(dirPath);
        if (parent !== dirPath) entries.push({ name: '..', path: parent, isDir: true });
        const items = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const item of items) {
            const fullPath = path.join(dirPath, item.name);
            entries.push({ name: item.name, path: fullPath, isDir: item.isDirectory() });
        }
        entries.sort((a, b) => {
            if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
            return a.name.localeCompare(b.name);
        });
        res.json({ path: dirPath, entries: entries.slice(0, 200) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/workspace/validate', (req, res) => {
    const { path: dirPath } = req.body;
    if (!dirPath) {
        return res.status(400).json({ valid: false, error: 'path is required' });
    }
    try {
        const exists = fs.existsSync(dirPath);
        if (!exists) {
            return res.json({ valid: false, error: '路径不存在', path: dirPath });
        }
        const isDir = fs.statSync(dirPath).isDirectory();
        if (!isDir) {
            return res.json({ valid: false, error: '路径不是有效目录', path: dirPath });
        }
        // Check read access by trying to read directory
        try {
            fs.readdirSync(dirPath);
        } catch (readErr) {
            return res.json({ valid: false, error: '路径不可读，请检查权限', path: dirPath });
        }
        return res.json({ valid: true, path: dirPath, exists: true, isDirectory: true });
    } catch (e) {
        return res.status(500).json({ valid: false, error: e.message, path: dirPath });
    }
});

app.post('/api/local/workspace/save', (req, res) => {
    const { path: filePath, content } = req.body;
    if (!filePath) return res.status(400).json({ error: 'path is required' });
    try {
        fs.writeFileSync(filePath, content || '', 'utf-8');
        res.json({ saved: true, path: filePath });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ── Toolchain probe ────────────────────────────────────────────────
//
// [L2] 三态：`found:true`（探到了版本）/ `found:false`（where.exe 明确说没有）/
//   `found:null`（判不了：含 shell 元字符被拒、where 跑不起来、起得来但 --version 不认、
//   超时、EINVAL/EPERM）。
//   为什么必须三态：这条端点的输出会进模型的"这台机器有什么"事实表；把"判不了"写成"没有"
//   会让上游去买一个已经装好的东西（F47 文档里"本机实测 mvn found:false"就是这么来的假阴性，
//   同一时刻后端自己把 mvn 跑起来了）。取不到 ≠ 没有。

/** Windows 上裸命令/`.cmd` shim 的实测与三条纪律见 src/runtime/winLauncher.js 顶部。 */
function probeOneTool(name, budgetMs) {
    return new Promise((resolve) => {
        const L = resolveLauncher(name);
        if (L.mode === 'refuse') return resolve({ key: name, found: null, reason: L.reason });
        if (L.notFound) return resolve({ key: name, found: false, reason: L.reason });

        const budget = Math.max(800, Math.min(5000, Number(budgetMs) || 5000));
        const variants = [['--version'], ['version']];
        let idx = 0;
        let settled = false;
        const done = (r) => { if (!settled) { settled = true; resolve(r); } };

        const attempt = () => {
            if (idx >= variants.length) {
                return done({
                    key: name, found: null,
                    reason: `命令已解析（${L.resolved || name}）但两种版本写法都起不来（判不了）`,
                });
            }
            const argv = [...L.args, ...variants[idx++]];
            let finished = false;
            const finish = (r) => { if (!finished) { finished = true; done(r); } };
            const via = L.mode === 'cmd' ? 'cmd' : 'direct';
            try {
                const child = execFile(L.file, argv, {
                    timeout: budget, encoding: 'utf-8', windowsHide: true, maxBuffer: 256 * 1024,
                }, (error, stdout, stderr) => {
                    const text = String(stdout || '').trim();
                    if (text) {
                        return finish({
                            key: name, found: true, via,
                            version: text.split(/\r?\n/)[0].trim().slice(0, 80),
                        });
                    }
                    // 有 stderr / 数字退出码 = 命令**真的跑起来了**（只是不认这个参数）→ 换写法再试
                    const numericExit = error && typeof error.code === 'number';
                    if ((stderr && String(stderr).trim()) || numericExit) return attempt();
                    const isTimeout = !!(error && (error.killed || error.signal === 'SIGTERM'));
                    const code = error && error.code ? String(error.code) : 'unknown';
                    finish({
                        key: name, found: null, via,
                        reason: isTimeout ? '探测超时（判不了）' : `无法执行: ${code}（判不了）`,
                    });
                });
                // 双写防护：execFile 的 spawn 失败会同时触发回调与 'error'（run 端点曾因此打死进程）
                child.on('error', (err) => {
                    const code = err && err.code ? String(err.code) : 'unknown';
                    finish({ key: name, found: null, via, reason: `无法执行: ${code}（判不了）` });
                });
            } catch (e) {
                const code = e && e.code ? String(e.code) : 'unknown';
                finish({ key: name, found: null, via, reason: `spawn 拒绝: ${code}（判不了）` });
            }
        };
        attempt();
    });
}

app.post('/api/local/workspace/probe', async (req, res) => {
    const { tools = [] } = req.body || {};
    if (!Array.isArray(tools)) return res.status(400).json({ error: 'tools must be an array' });
    const names = tools.map((t) => String(t).trim()).filter(Boolean).slice(0, 16);
    // 并发 + 总预算：每个工具都是一次 --version 子进程（mvn 冷启动 1-3s），串行 8 个最坏 24s+。
    // 预算内回不来的写 found:null，绝不写 false。
    const TOTAL_BUDGET_MS = 12_000;
    const startedAt = Date.now();
    const results = await Promise.all(names.map((name) =>
        probeOneTool(name, TOTAL_BUDGET_MS - (Date.now() - startedAt))));
    res.json({ platform: os.platform(), arch: os.arch(), tools: results });
});

// ═══════════════════════════════════════════════════════════════════
// CodeAgent implementation pipeline endpoints
//
// These back the __CMD__ actions emitted by the Java backend's
// LanguageAdapter implementations: write, delete, restore_bak, delete_bak,
// run. Every action that mutates user files keeps a sibling .CodeAgent.bak
// snapshot so failed implementations can be undone. The `run` action is
// the only one that can spawn arbitrary subprocesses; the Java backend
// is expected to have gated it with a user confirmation prompt already
// (see agentCommandSafety.js), but we also apply OS-level safeguards
// here (timeouts, no shell, no piping).
// ════════════════════════════════════════════════════════════════════

const BAK_SUFFIX = '.CodeAgent.bak';

/**
 * Make sure {@code childPath} is either inside {@code parentPath} (or equal
 * to it) before we touch it. Returns the resolved absolute path on success,
 * or null if the path would escape the parent.
 */
function resolveInside(parentPath, childPath) {
    if (!parentPath || !childPath) return null;
    const normParent = path.resolve(parentPath);
    const resolved = path.resolve(childPath);
    // path.resolve on Windows is case-insensitive at the OS layer, but
    // path.relative normalizes case, so a trailing check is enough.
    const rel = path.relative(normParent, resolved);
    if (!rel || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
        return resolved;
    }
    return null;
}

app.post('/api/local/workspace/write', (req, res) => {
    const { path: targetPath, content, backup_path: backupPath } = req.body;
    if (!targetPath) return res.status(400).json({ error: 'path is required' });
    try {
        // If a backup path was provided, copy the current file there first
        // (no-op if the file doesn't exist yet — that's a CREATE).
        if (backupPath && fs.existsSync(targetPath)) {
            fs.copyFileSync(targetPath, backupPath);
        }
        const dir = path.dirname(targetPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(targetPath, content || '', 'utf-8');
        res.json({
            written: true,
            path: targetPath,
            bytes: Buffer.byteLength(content || '', 'utf-8'),
            backup: backupPath && fs.existsSync(backupPath) ? backupPath : null,
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/workspace/mkdir', (req, res) => {
    const { path: targetPath } = req.body;
    if (!targetPath) return res.status(400).json({ error: 'path is required' });
    try {
        fs.mkdirSync(targetPath, { recursive: true });
        res.json({ created: true, path: targetPath });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/workspace/copy', (req, res) => {
    const { from: fromPath, to: toPath } = req.body;
    if (!fromPath || !toPath) {
        return res.status(400).json({ error: 'from and to are required' });
    }
    try {
        const stat = fs.statSync(fromPath);
        if (!stat.isDirectory()) {
            // File copy — ensure target dir exists.
            const dir = path.dirname(toPath);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            fs.copyFileSync(fromPath, toPath);
            return res.json({ copied: true, from: fromPath, to: toPath, type: 'file' });
        }
        // Directory copy — recreate tree recursively.
        const copyRecursive = (src, dst) => {
            fs.mkdirSync(dst, { recursive: true });
            for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
                const s = path.join(src, entry.name);
                const d = path.join(dst, entry.name);
                if (entry.isDirectory()) copyRecursive(s, d);
                else fs.copyFileSync(s, d);
            }
        };
        copyRecursive(fromPath, toPath);
        res.json({ copied: true, from: fromPath, to: toPath, type: 'directory' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/workspace/delete_file', (req, res) => {
    const { path: targetPath } = req.body;
    if (!targetPath) return res.status(400).json({ error: 'path is required' });
    try {
        if (!fs.existsSync(targetPath)) {
            return res.json({ deleted: false, path: targetPath, reason: 'not_found' });
        }
        const stat = fs.statSync(targetPath);
        if (stat.isDirectory()) {
            return res.status(400).json({ error: 'Refusing to delete a directory; use a recursive flag explicitly' });
        }
        fs.unlinkSync(targetPath);
        res.json({ deleted: true, path: targetPath });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/workspace/restore_bak', (req, res) => {
    const { from: fromPath, to: toPath } = req.body;
    if (!fromPath || !toPath) {
        return res.status(400).json({ error: 'from and to are required' });
    }
    try {
        if (!fs.existsSync(fromPath)) {
            return res.status(404).json({ error: 'Backup not found: ' + fromPath });
        }
        const dir = path.dirname(toPath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.copyFileSync(fromPath, toPath);
        res.json({ restored: true, from: fromPath, to: toPath });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/local/workspace/delete_bak', (req, res) => {
    const { path: targetPath } = req.body;
    if (!targetPath) return res.status(400).json({ error: 'path is required' });
    try {
        // Refuse to delete anything that doesn't look like a CodeAgent backup
        // — protects against malicious __CMD__ actions trying to nuke
        // unrelated files.
        if (!targetPath.endsWith(BAK_SUFFIX)) {
            return res.status(400).json({
                error: `Refusing to delete ${targetPath}; only paths ending in ${BAK_SUFFIX} are allowed`,
            });
        }
        if (fs.existsSync(targetPath)) {
            fs.unlinkSync(targetPath);
        }
        res.json({ deleted: true, path: targetPath });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

/**
 * Run a command on the user's machine. This endpoint is invoked by the
 * frontend AFTER the user has confirmed a `run` command via the safety
 * dialog. The Java backend is the source of trust — the `requires_confirmation`
 * flag on the wire and the local DANGEROUS_PATTERNS scan have both been
 * satisfied by the time we get here. The endpoint applies one more layer
 * of defence: argv-only spawn (no shell), a hard timeout, and a cap on
 * captured output size.
 */
const MAX_RUN_OUTPUT_BYTES = 2 * 1024 * 1024; // 2MB
const MAX_RUN_TIMEOUT_SECONDS = 600;
const DEFAULT_RUN_TIMEOUT_SECONDS = 60;

/**
 * [F63①] 命令输出的字符集。
 *
 * Windows 中文控制台（javac/mvn/cmd 内建）写出的字节是 GBK(cp936)，而 execFile 默认按
 * UTF-8 解 —— 非法序列变成 U+FFFD，**信息当场销毁**，后端再怎么解码都救不回来
 * （2026-10-06 真机：注入给修复模型的编译报错「找不到符号」在日志里已是 efbfbd）。
 *
 * 规则：整段先按严格 UTF-8 解 —— 解得通说明输出本来就是 UTF-8，逐字不变（旧行为无回归）；
 * 解不通才按调用方指定的字符集（默认 GBK 系）重解。返回值带上**实际用的编码**，
 * 让调用方的日志与模型上下文能说清"这句话是谁解的"。
 */
function decodeConsoleOutput(buf, preferredEncoding) {
    if (buf == null) return { text: '', encoding: 'utf-8' };
    if (typeof buf === 'string') return { text: buf, encoding: 'utf-8(passthrough)' };
    const pref = String(preferredEncoding || '').trim();
    // 调用方点名要某种编码时先按它解（例如已知该项目输出 UTF-8 的构建工具）。
    if (pref && !/^(auto|utf-8|utf8)$/i.test(pref)) {
        try {
            return { text: new TextDecoder(pref).decode(buf), encoding: pref };
        } catch (e) {
            // 端侧 ICU 不认这个名字 → 落回自动判定，不硬失败
        }
    }
    try {
        return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
    } catch (e) {
        for (const cs of ['gbk', 'cp936', 'big5', 'windows-1252']) {
            try {
                return { text: new TextDecoder(cs).decode(buf), encoding: cs };
            } catch (ignored) {
                // 逐个试，全不认再落最后一条
            }
        }
        return { text: String(buf), encoding: 'utf-8(inconsistent)' };
    }
}

app.post('/api/local/workspace/run', (req, res) => {
    const {
        command,
        args = [],
        cwd,
        workspace_root,
        code,
        extension,
        timeoutSeconds = DEFAULT_RUN_TIMEOUT_SECONDS,
        tailLines = 200,
        skipIfNoTestScript = false,
        outputEncoding = '',
    } = req.body;

    if (!command) return res.status(400).json({ error: 'command is required' });
    if (!Array.isArray(args)) return res.status(400).json({ error: 'args must be an array' });

    const timeout = Math.max(1, Math.min(MAX_RUN_TIMEOUT_SECONDS, Number(timeoutSeconds) || DEFAULT_RUN_TIMEOUT_SECONDS));
    const resolvedCwd = cwd ? path.resolve(cwd) : process.cwd();

    // [L4] 越界 cwd 先判掉：这条命令真会在那个目录跑起来，不能只靠"目录存在"当安全凭据。
    const cwdOut = cwdGuard(resolvedCwd, workspace_root);
    if (cwdOut) {
        return res.json({ output: '[拒绝执行] ' + cwdOut, exit_code: 126, timed_out: false, duration_ms: 0 });
    }

    // 目录不存在时 execFile 只会报 `spawn <cmd> ENOENT` —— 那句话把"命令没装"和"你给的目录不对"
    // 混成一条, 调用方（模型）看不出该改哪一个。这里先判掉, 并仍按 200 + output 回：
    // 非 2xx 会被前端 axios 吞成 "Request failed with status code 400", 原因就丢了。
    if (!fs.existsSync(resolvedCwd) || !fs.statSync(resolvedCwd).isDirectory()) {
        return res.json({
            output: 'cwd 不存在或不是目录: ' + resolvedCwd + '（工作区相对目录要先按工作区解析成绝对路径）',
            exit_code: 1,
            timed_out: false,
            duration_ms: 0,
        });
    }

    // If the backend wants to run an inline code blob (the legacy Python /
    // Node / Java case), write it to a temp file inside the cwd and pass
    // the path in args. We deliberately do NOT shell-eval the code.
    let effectiveArgs = args.map((a) => String(a));
    let tempFile = null;
    if (typeof code === 'string' && code.length > 0) {
        const ext = (extension || '.tmp').replace(/[^.\w]/g, '');
        tempFile = path.join(resolvedCwd, `.CodeAgent_run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
        try {
            fs.writeFileSync(tempFile, code, 'utf-8');
        } catch (e) {
            return res.status(500).json({ error: 'Failed to write temp code file: ' + e.message });
        }
        // Replace any ${CODE_FILE} placeholder with the real path
        effectiveArgs = effectiveArgs.map((a) => a === '${CODE_FILE}' ? tempFile : a);
        if (!effectiveArgs.some((a) => a === tempFile)) {
            effectiveArgs.push(tempFile);
        }
    }

    console.log(`[Local Agent] run: ${command} ${effectiveArgs.map((a) => /\s/.test(a) ? `"${a}"` : a).join(' ')} (cwd=${resolvedCwd}, timeout=${timeout}s)`);

    // [L1] Windows: 裸命令 / `.cmd` shim 统一经 resolveLauncher 转成"真的能 spawn 的形态"。
    //   旧逻辑只在 resolvedCwd **内**找 .cmd/.bat —— PATH 上的 mvn/npm/pnpm/yarn（全是 .cmd shim）
    //   一个都找不到，仍旧走 execFile(shell:false) → ENOENT/EINVAL，每一条装依赖/起进程都必然 [exit=1]。
    //   实测与三条设计纪律见 src/runtime/winLauncher.js 顶部。
    const launcher = resolveLauncher(command, { cwd: resolvedCwd });
    if (launcher.mode === 'refuse') {
        cleanupTemp();
        return res.json({ output: '[拒绝执行] ' + launcher.reason, exit_code: 126, timed_out: false, duration_ms: 0 });
    }
    if (launcher.notFound) {
        cleanupTemp();
        return res.json({ output: launcher.reason, exit_code: 127, timed_out: false, duration_ms: 0 });
    }
    if (launcher.mode === 'cmd') {
        console.log(`[Local Agent] launcher: ${command} → ${launcher.file} ${launcher.args.join(' ')}`
            + ` (resolved=${launcher.resolved || 'PATH'}, cwd=${resolvedCwd})`);
    }
    const launchFile = launcher.file;
    const launchArgs = [...launcher.args, ...effectiveArgs];

    // Special-case: skip npm test if there's no "test" script (saves the
    // user a useless failed build).
    if (skipIfNoTestScript && (command === 'npm' || command === 'pnpm' || command === 'yarn')) {
        const pkgPath = path.join(resolvedCwd, 'package.json');
        if (!fs.existsSync(pkgPath)) {
            cleanupTemp();
            return res.json({ output: '[no package.json, skipped]', exit_code: 0, timed_out: false });
        }
        try {
            const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
            if (!pkg.scripts || !pkg.scripts.test) {
                cleanupTemp();
                return res.json({ output: '[no "test" script, skipped]', exit_code: 0, timed_out: false });
            }
        } catch (e) {
            // fall through and let npm complain
        }
    }

    const startedAt = Date.now();
    // 一个请求只许写一次响应：execFile 遇到 spawn 失败（cwd 不存在 / 命令找不到）时，回调和
    // child.on('error') 都会跑，两处各 res.json() 会抛 ERR_HTTP_HEADERS_SENT —— 未捕获 = 整个
    // sidecar 进程死掉（2026-10-02 实测：一条 npm ci 打错目录就把用户机代理弄死了一晚上）。
    let responded = false;

    function finishRun(combined, exitCode, timedOut, encoding) {
        cleanupTemp();
        if (responded) return;
        responded = true;
        const elapsed = Date.now() - startedAt;
        // Keep tail of stdout+stderr
        const tail = trimToTail(combined, tailLines);
        res.json({
            output: tail,
            exit_code: exitCode,
            timed_out: !!timedOut,
            duration_ms: elapsed,
            // [F63①] 实际用的解码 —— 调用方的日志与模型上下文要能指出"这句话是谁解的"
            output_encoding: encoding || 'utf-8',
        });
    }

    if (SANDBOX.enabled) {
        // P2-7: 沙箱 OS 级强制（可选, 默认关闭）— 命令在预创建容器内执行。
        // 走 sandboxExecutor 统一入口, 本地/容器双路径由开关分发; 默认关闭时行为与现状一致。
        runInSandbox({
            command: launchFile,
            args: launchArgs,
            cwd: resolvedCwd,
            timeoutMs: timeout * 1000,
            hostTempFile: tempFile,
        }, SANDBOX)
            .then((r) => finishRun(r.output, r.exitCode, r.timedOut, 'utf-8(sandbox)'))
            .catch((err) => {
                // 沙箱失败也是一条"有退出码的输出"，不要另写一次响应（同上：双写会打死进程）
                finishRun('sandbox run failed: ' + err.message, 1, false, 'utf-8(literal)');
            });
    } else {
        const child = execFile(launchFile, launchArgs, {
            cwd: resolvedCwd,
            timeout: timeout * 1000,
            maxBuffer: MAX_RUN_OUTPUT_BYTES,
            windowsHide: true,
            // [F63①] 取原始字节，字符集由 decodeConsoleOutput 判 —— execFile 默认 utf-8 会把
            // GBK 控制台输出解成不可复原的 U+FFFD。
            encoding: 'buffer',
            // shell:false is the default for execFile; keep argv-only
        }, (error, stdout, stderr) => {
            const timedOut = error && (error.killed || error.signal === 'SIGTERM') && error.code === null;
            const exitCode = error && typeof error.code === 'number' ? error.code : (error ? 1 : 0);
            // buffer 形态下"空输出"要看 length：Buffer.alloc(0) 是 truthy 的，直接用 !stdout 判
            // 会让 spawn 失败那一格永远进不去（原因就丢了）。
            const stdoutBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.alloc(0);
            const stderrBuf = Buffer.isBuffer(stderr) ? stderr : Buffer.alloc(0);
            const spawnFail = error && stdoutBuf.length === 0 && stderrBuf.length === 0
                && typeof error.code !== 'number';
            // spawn 失败时 stdout/stderr 全空，只回 exit=1 等于让调用方无从下手 —— 把原因写进输出
            if (spawnFail) {
                return finishRun(String((error && (error.message || error)) || ''), exitCode, timedOut,
                    'utf-8(spawn-error)');
            }
            const decoded = decodeConsoleOutput(Buffer.concat([stdoutBuf, stderrBuf]), outputEncoding);
            finishRun(decoded.text, exitCode, timedOut, decoded.encoding);
        });

        child.on('error', (err) => {
            finishRun(String((err && err.message) || err), 1, false, 'utf-8(spawn-error)');
        });
    }

    function cleanupTemp() {
        if (tempFile) {
            try { fs.unlinkSync(tempFile); } catch (e) { /* ignore */ }
        }
    }
});

/**
 * Keep only the last N lines of a (possibly huge) string. Used to bound
 * the output the backend sees so the LLM context window isn't blown out.
 */
function trimToTail(text, lines) {
    if (!text) return '';
    const arr = text.split(/\r?\n/);
    if (arr.length <= lines) return text;
    return `... (${arr.length - lines} earlier lines omitted) ...\n` + arr.slice(-lines).join('\n');
}

// ── Phase 1 / C-1+C-2: persistent shell (bash) ────────────────────────
//
// New unified command-execution surface. The legacy `workspace/run`,
// `local/execute`, and `local/db` endpoints are NOT removed; they remain
// in place for backwards compat. New callers should prefer this endpoint
// because it provides:
//   - cwd / env preservation across requests (same shellId)
//   - explicit per-command timeout (capped at 10 min)
//   - output truncation (2 MB)
//   - structured status / exitCode / timedOut response
//
// The safety model is unchanged: the Java backend is the trust boundary
// and only forwards commands that the frontend's `agentCommandSafety`
// dialog has cleared. This endpoint deliberately does NOT re-run that
// scan — that would require duplicating the entire DANGEROUS_PATTERN /
// EXPLICIT_SAFE_SHAPES machinery on the server.
import { getOrCreate, get, kill as killShellById, list as listShells, killAll as killAllShells } from './src/runtime/shellRegistry.js';
import { analyzeCommand, setDefaultRules as setAnalyzerRules, setDefaultAction as setAnalyzerAction, DEFAULT_RULES as ANALYZER_DEFAULT_RULES } from './src/runtime/commandAnalyzer.js';
import { createTask as createBgTask, get as getTask, list as listTasks, kill as killTask, killAll as killAllTasks, summarize as summarizeTask } from './src/runtime/taskRegistry.js';
import { killOrphansByCwd, scanProcessesByCwd, forceKill, listCommandLines, isUnderPath } from './src/runtime/processGroup.js';
import { probePortListening, listListeners } from './src/runtime/portProbe.js';
import { collectProcListen, listPpidTable } from './src/runtime/procListen.js';
import { attributeOwnedPids } from './src/runtime/sweepOwnership.js';
import { recordWorkspacePorts, workspacePortsOf } from './src/runtime/workspacePorts.js';
import { webfetch, WebfetchError } from './src/runtime/webfetch.js';
import { websearch, WebsearchError } from './src/runtime/websearch.js';
import { write as todoWrite, read as todoRead, updateItem as todoUpdate, clear as todoClear } from './src/runtime/todoStore.js';
import { create as qCreate, get as qGet, listPending as qListPending, listAll as qListAll, answer as qAnswer } from './src/runtime/questionQueue.js';

app.post('/api/local/bash', async (req, res) => {
    const {
        shellId,
        command,
        cwd,
        workspace_root,
        env,
        timeoutMs = 60_000,
        // Phase 2 (C-7): the frontend's permission dialog sets this to
        // `true` after the user clicks "Allow" for an `ask` decision.
        // `deny` decisions are still rejected server-side regardless.
        confirmed = false,
        // Phase 2 (C-7): rule namespace, default 'default'.
        namespace = 'default',
        // Phase 3 (C-3): when true, the command runs asynchronously
        // and the response is `{ taskId, status: 'running' }` instead
        // of the full result. Use `GET /api/local/bash/tasks/:id`
        // to poll or `DELETE` to cancel.
        background = false,
    } = req.body || {};

    if (typeof command !== 'string' || command.length === 0) {
        return res.status(400).json({ status: 'error', error: 'command is required' });
    }
    if (command.length > 64 * 1024) {
        return res.status(400).json({ status: 'error', error: 'command exceeds 64KB limit' });
    }
    if (typeof timeoutMs !== 'number' || timeoutMs < 1000 || timeoutMs > 600_000) {
        return res.status(400).json({ status: 'error', error: 'timeoutMs must be 1000..600000' });
    }

    // [L4] cwd 越界守卫（判据与理由见 /workspace/run 上方的 cwdGuard 注释）。
    //   proc_start（F47·C3）走的就是这条端点 —— 一个**常驻**进程在越界目录起来，比一次性的 run 更难收拾。
    const bashCwdOut = cwdGuard(typeof cwd === 'string' && cwd ? cwd : process.cwd(), workspace_root);
    if (bashCwdOut) {
        return res.status(403).json({ status: 'denied', reason: bashCwdOut });
    }

    // Phase 2 (C-5+C-7): run the AST-style analyzer. It evaluates each
    // subcommand independently and reports deny/ask/allow. This runs
    // BEFORE shell allocation so denied commands are cheap to reject.
    const analysis = analyzeCommand(command, { namespace });
    if (analysis.decision === 'deny') {
        return res.status(403).json({
            status: 'denied',
            reason: analysis.reason,
            analysis,
        });
    }
    if (analysis.decision === 'ask' && !confirmed) {
        return res.status(200).json({
            status: 'needs_confirmation',
            reason: analysis.reason,
            analysis,
        });
    }

    // Phase 3 (C-3): background tasks skip the persistent-shell queue
    // and run in a freshly-spawned child. We still pass cwd/env so
    // the user gets the same "feel" of working in their project.
    if (background) {
        const task = createBgTask({
            command,
            cwd: typeof cwd === 'string' ? cwd : process.cwd(),
            env: (env && typeof env === 'object') ? { ...process.env, ...env } : process.env,
            timeoutMs,
            analysisReason: analysis.reason,
        });
        return res.status(202).json({
            status: 'running',
            taskId: task.id,
            analysis,
        });
    }

    let created = false;
    let shell;
    try {
        const result = getOrCreate({
            id: shellId,
            cwd: typeof cwd === 'string' ? cwd : undefined,
            env: (env && typeof env === 'object') ? env : undefined,
        });
        shell = result.shell;
        created = result.created;
    } catch (err) {
        return res.status(500).json({ status: 'error', error: 'Failed to start shell: ' + err.message });
    }

    if (!shell.alive) {
        return res.status(503).json({ status: 'error', error: 'Shell not alive', shellId: shell.id });
    }

    try {
        const execResult = await shell.exec(command, { timeoutMs });
        return res.json({
            status: execResult.status,
            shellId: shell.id,
            created,
            exitCode: execResult.exitCode,
            stdout: execResult.stdout,
            stderr: execResult.stderr,
            timedOut: execResult.timedOut,
            durationMs: execResult.durationMs,
            analysis,
        });
    } catch (err) {
        return res.status(500).json({ status: 'error', error: err.message, shellId: shell.id });
    }
});

app.get('/api/local/bash', (req, res) => {
    res.json({ shells: listShells() });
});

app.delete('/api/local/bash/:id', (req, res) => {
    const ok = killShellById(req.params.id);
    res.json({ killed: ok });
});

// Phase 3 (C-3+C-4): background-task endpoints. We expose three
// operations on `/api/local/bash/tasks`:
//   GET    /                → list of tasks
//   GET    /:id             → single task snapshot
//   DELETE /:id             → terminate (process-group kill)
app.get('/api/local/bash/tasks', (req, res) => {
    res.json({ tasks: listTasks() });
});

app.get('/api/local/bash/tasks/:id', (req, res) => {
    const t = getTask(req.params.id);
    if (!t) return res.status(404).json({ status: 'error', error: 'Task not found' });
    res.json({ task: summarizeTask(t) });
});

/** 请求体里的 exclude_pids（只留正整数）—— 服务端递下来的"别杀我"名单，两个终止通道共用。 */
function readExcludePids(body) {
    return Array.isArray(body && body.exclude_pids)
        ? body.exclude_pids.map((p) => Number(p)).filter((p) => Number.isFinite(p) && p > 0)
        : [];
}

app.delete('/api/local/bash/tasks/:id', async (req, res) => {
    // sweep: true —— 停止腿的 proc_stop 走这里。终态任务（如 timeout）按 task_id 杀不动时，
    //   再按该任务的 cwd 做一次 OS 级兜底查杀，避免 mvn 遗留的孤儿 Java 进程继续占端口。
    // [C·2026-10-31] exclude_pids 必须透传：那次兜底扫的归属判据是"命令行含 task.cwd"，
    //   workspace 就是 autobot 仓库时它会命中后端自己（dogfood 实测把后端杀了）。
    const ok = await killTask(req.params.id, { sweep: true, excludePids: readExcludePids(req.body) });
    res.json({ killed: ok });
});

// [C·2026-10-31] proc_stop {pid} —— 显式目标的终止腿：只杀用户看得见的那一个 pid（连同子进程树）。
//   为什么不复用 DELETE /tasks/:id：那个键是**端侧自己登记过的台账 id**，sidecar 重启后台账清空，
//   残留的孤儿进程只剩 pid 可指。两道本地守卫：
//   ① 自身/父进程永不杀；② 调用方递来的 exclude_pids（服务端把后端自己的进程族随手令带下来）。
app.post('/api/local/bash/kill-pid', async (req, res) => {
    try {
        const pid = Number(req.body && req.body.pid)
        if (!Number.isFinite(pid) || pid <= 0 || Math.floor(pid) !== pid) {
            return res.status(400).json({ status: 'error', error: 'kill-pid 需要正整数 pid' })
        }
        const exclude = new Set([process.pid, process.ppid, ...readExcludePids(req.body)])
        if (exclude.has(pid)) {
            return res.status(403).json({ status: 'error', error: `pid=${pid} 是 sidecar 自己的进程族，拒杀` })
        }
        const r = await forceKill(pid)
        res.json({ killed: r.killed, pid, exitCode: r.exitCode, error: r.error })
    } catch (err) {
        res.status(500).json({ status: 'error', error: err.message })
    }
});

// [C·2026-10-31 归属判据] sweep 的强证据：本会话登记的 pid 树（tree）+ 端口归属（port）。
//   为什么要有这一格：旧判据只有「命令行里含该 cwd」这一条弱证据，且是子串匹配 —— workspace
//   就是 autobot 仓库时后端自己也会进来（dogfood 实测），前缀共享的对手仓库、命令行里把路径当
//   内容写着的进程同样会进来。判据在 `sweepOwnership.js`（纯函数），这里只做 I/O 拼装：
//   登记表 → 根 pid → PID/PPID 表 → 监听表 → 证据表。任一枚举失败都如实带回，绝不折成"没有"。
async function collectSweepOwnership(cwd, procs) {
    const tasks = listTasks();
    const known = workspacePortsOf(cwd);
    // 只有本工作区真有登记任务时才多枚举一次 PID→PPID（枚举贵，且只有这一段用得上）
    let ppidOf = new Map();
    let treeErr = '';
    const maybeTree = tasks.some((t) => {
        const pid = Number(t && t.pid);
        const taskCwd = String((t && t.cwd) || '');
        return pid > 0 && taskCwd && isUnderPath(taskCwd, cwd);
    });
    if (maybeTree) {
        const tbl = await listPpidTable();
        if (tbl.code === 0 && tbl.ppidOf && tbl.ppidOf.size > 0) ppidOf = tbl.ppidOf;
        else treeErr = tbl.err || '进程树枚举没给出可判的结果（只认根 pid）';
    }
    // 端口那一级：只在有账时才读监听表。没账 = 这一级今天给不出归属，不是"没有端口"。
    let listenRows = [];
    let listenErr = '';
    if (known.ports.size > 0) {
        const l = await listListeners();
        listenRows = l.rows || [];
        if (!l.raw && l.err) listenErr = l.err;
    }
    const own = attributeOwnedPids({ cwd, tasks, procs, ppidOf, listenRows, knownPorts: known.ports });
    return { ...own, diag: {
        ...own.diag,
        known_port_list: [...known.ports],
        port_sources: known.sources,
        expired_ports: known.expired,
        tree_enum_err: treeErr,
        listen_enum_err: listenErr,
        // 登记任务里有谁没被认成根、为什么（pid 复用守卫拒了谁）—— 没有这一格，"树这一级为空"
        // 就只能靠猜原因。
        rejected_tasks: own.notes,
    } };
}

// [方案C 兜底] proc_sweep —— 现查无登记任务（如 sidecar 重启后 taskRegistry 被清空）时，
//   按工作区目录做一次 OS 级兜底清扫：杀掉命令行里含该目录的残留进程（mvn 遗留的孤儿 Java 等），
//   排除自身/父进程。这是"停止腿看不见但确实还在跑"的服务唯一的清场手段。
//
// [C·2026-10-31] 两段式 + 用户确认：这一格是**唯一**没有命令可分析的破坏性动作（按 cwd 匹配而不是
//   一个可审的命令字符串），所以确认必须落在"要杀哪几条"上：
//   ① `dry_run:true` → 只枚举候选（真机 2026-10-31 那次事故里，盲扫把后端自己当成孤儿杀了 ——
//      用户看不见候选就等于在盲签）；
//   ② 不带 `confirmed:true` 的实杀请求 → 回 `needs_confirmation` + 候选，不杀；
//   ③ `confirmed:true` 才真杀，且 `exclude_pids`（调用方把自己的 pid 递进来）与 `exclude_markers`
//      在同一份判据里参与排除。
//   ④ [归属判据] 候选必须有证据（tree / port / path，见 `collectSweepOwnership`）：预览与实杀
//      共用同一份枚举与同一张证据表，回传里逐条带 `evidence`。
app.post('/api/local/bash/sweep', async (req, res) => {
    try {
        const cwd = String((req.body && req.body.cwd) || '').trim();
        if (!cwd) return res.status(400).json({ status: 'error', error: 'sweep 需要 cwd' });
        const excludePids = readExcludePids(req.body);
        const excludeMarkers = Array.isArray(req.body && req.body.exclude_markers)
            ? req.body.exclude_markers.map(String).filter((m) => m.trim().length > 0)
            : [];
        // 用户确认过的那一批 pid（只杀这批：预览之后新起的进程用户没见过，不许顺带杀掉）。
        // 三态必须保留：没带 only_pids（undefined）→ 不设限（旧调用方/兜底流程照旧按 cwd 全收）；
        // 带了数组 → 只认这份名单，空名单/全垃圾 → 一条都不杀（fail-safe，不许退化成盲扫）。
        const onlyRaw = req.body ? req.body.only_pids : undefined;
        const onlyPids = Array.isArray(onlyRaw)
            ? onlyRaw.map((p) => Number(p)).filter((p) => Number.isFinite(p) && p > 0)
            : undefined;
        // 一次枚举、一张证据表：预览与实杀看到的是同一批进程
        const listing = await listCommandLines();
        const own = await collectSweepOwnership(cwd, listing.procs);
        const sel = { excludePids, excludeMarkers, onlyPids, ownedPids: own.evidence, listing };
        // ①/② 只读预览：命中谁先摊开给人看（枚举失败也要如实回，不能折成"没有"）
        const dryRun = req.body && req.body.dry_run === true;
        const notConfirmed = !(req.body && req.body.confirmed === true);
        if (dryRun || notConfirmed) {
            const scan = await scanProcessesByCwd(cwd, sel);
            const reason = '清扫会强杀这台机器上命令行含该目录的进程，且不受 git 撤销影响 —— '
                + '先核对下面这些命中的是不是你要停的那一个。';
            if (req.body && req.body.dry_run === true) {
                return res.json({ status: 'candidates', cwd, reason,
                    enumerated: scan.enumerated, matched: scan.matched, via: scan.via,
                    enumErr: scan.enumErr, anchors: scan.anchors, candidates: scan.procs,
                    operandOnly: scan.operandOnly, ownership: own.diag });
            }
            return res.json({ status: 'needs_confirmation', cwd, reason,
                enumerated: scan.enumerated, matched: scan.matched, via: scan.via,
                enumErr: scan.enumErr, anchors: scan.anchors, candidates: scan.procs,
                operandOnly: scan.operandOnly, ownership: own.diag });
        }
        const r = await killOrphansByCwd(cwd, sel);
        // 诊断透传：枚举通道（via）/条数、命中条数、逐条的 taskkill 退出码与 stderr —— "一个都没
        //   杀到"时必须说得出原因（权限/进程已不在/枚举整条空回），否则停止腿只能拿到一个 false。
        res.json({ killed: r.killed, enumerated: r.enumerated, matched: r.matched,
            via: r.via, enumErr: r.enumErr, detail: r.detail, ownership: own.diag });
    } catch (err) {
        res.status(500).json({ status: 'error', error: err.message });
    }
});

// [F72·枚23/枚26] proc_port_probe —— 只读探一个端口现在有没有进程在听（读**现有监听表**，
//   不做绑定试探：那会短暂占口，且只回答"我能不能占"而不是"谁在听"）。
//   三态是这一格的全部意义：枚举失败必须回 unknown，绝不能折成 free ——
//   "没探到"和"没有"是两件事（真机 12:55 那轮就是被这两个词混过去的）。
app.post('/api/local/bash/port-probe', async (req, res) => {
    try {
        const r = await probePortListening(req.body && req.body.port);
        res.json({ state: r.state, port: r.port, pids: r.pids, via: r.via,
            enumerated: r.enumerated, error: r.error });
    } catch (err) {
        res.status(500).json({ status: 'error', error: err.message });
    }
});

// [F72·枚35] proc_listen —— 只读事实：某个后台任务(task_id)的**进程树此刻在听哪些口**。
//   为什么不能复用 port-probe：那一格要一个"端口"当输入，而 npm 包了一层 node、端口在子进程上，
//   账上这条腿的端口格是空的 → 永不铸探针（§0.④）。这一格按 task_id 顺 pid 树，不看端口格。
//   返回逐行原料 {pid, port, address, channel}，服务端只当账上的原料，不解读、不筛口。
app.post('/api/local/bash/proc-listen', async (req, res) => {
    try {
        const r = await collectProcListen({
            taskId: String((req.body && req.body.task_id) || '').trim(),
            rootPid: req.body && req.body.pid,
        });
        // [C·2026-10-31] 落一笔"端口归属"账：这条任务的树此刻在听的口，按 task.cwd 记进本会话账本，
        //   供之后的 sweep 认"命令行里没有工作区路径的孤儿"（传的是实测原料，不是猜的归属）。
        try {
            const taskCwd = String((getTask(r.task_id) || {}).cwd || '');
            if (taskCwd && Array.isArray(r.listeners) && r.listeners.length > 0) {
                recordWorkspacePorts(taskCwd, r.listeners, 'proc-listen');
            }
        } catch (_) { /* 落账失败不影响回传（它只是给后续 sweep 的证据） */ }
        res.json(r);
    } catch (err) {
        res.status(500).json({ status: 'error', error: err.message });
    }
});

// [P4-A·运行时确认] proc-scan —— 只读事实：**这个工作区里此刻有没有进程在跑、它们在听哪些口**。
//   为什么要有这一格：用户问"前后端是不是都起来了"时，代码通道手里只有文件类动作，跑不出任何
//   运行时事实，交付就把缺口甩回给用户（"请提供日志 / 请自己 ps -ef"）。只读、不杀、不占口。
//   归属判据与停止腿同一套证据（tree / port / path，见 `collectSweepOwnership`），逐条带回
//   `evidence` —— 读这一方要能分清"确实是我起的"与"命令行里恰好写到了这个目录"。
//   两个枚举的失败各自如实带回（enumErr / listen.err），绝不折成"没有进程 / 没有在听"。
app.post('/api/local/bash/proc-scan', async (req, res) => {
    try {
        const cwd = String((req.body && req.body.cwd) || '').trim();
        const listing = await listCommandLines();
        const own = await collectSweepOwnership(cwd, listing.procs);
        const r = await scanProcessesByCwd(cwd, { ownedPids: own.evidence, listing });
        let listen = { via: '', enumerated: -1, rows: [], err: '' };
        let portsRecorded = { recorded: 0, ports: [] };
        try {
            const l = await listListeners();
            const pids = new Set(r.procs.map((p) => p.pid));
            listen = {
                via: l.via || '',
                enumerated: l.table && typeof l.table.size === 'number' ? l.table.size : -1,
                rows: (l.rows || []).filter((x) => pids.has(Number((x || {}).pid))),
                err: l.err || '',
            };
            // [C·2026-10-31] 落一笔端口账（本会话、按 cwd）：这些口确实有"这个工作区的进程"在听，
            //   之后 sweep 就能靠它认出"命令行里没有工作区路径的孤儿"（包装层死后 node/Java 还在听）。
            portsRecorded = recordWorkspacePorts(cwd, listen.rows, 'proc-scan');
        } catch (e) {
            listen = { via: '', enumerated: -1, rows: [], err: String((e && e.message) || e) };
        }
        res.json({ enumerated: r.enumerated, matched: r.matched, via: r.via,
            enumErr: r.enumErr, anchors: r.anchors || [], procs: r.procs, listen,
            // [口径 2026-11-01] 命中锚点、但只把该目录当操作对象参数（`--workspace <ws>`）而剔掉的条数
            operand_only: Number.isFinite(r.operandOnly) ? r.operandOnly : 0,
            ownership: own.diag, ports_recorded: portsRecorded });
    } catch (err) {
        res.status(500).json({ status: 'error', error: err.message });
    }
});

// Cleanup on shutdown — kill all persistent shells AND background
// tasks so child processes don't outlive the parent.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
        try { killAllShells(); } catch (_) {}
        try { killAllTasks(); } catch (_) {}
        // Let the default handler run so the server actually exits.
    });
}

// ───────────────────────────────────────────────────────────────────
// Phase 4 (C-6+C-8): webfetch / todowrite / question tool endpoints
// ───────────────────────────────────────────────────────────────────
// These mirror opencode's three "knowledge" tools. They are pure
// server-side primitives the Java backend can call on behalf of the
// LLM. Authorization is the same as `/api/local/bash`: the Java
// backend is the trust boundary and pre-screens requests; these
// endpoints just provide the runtime.

// websearch (P-3 v4) — search the web via Bing / DuckDuckGo / mock.
app.post('/api/local/websearch', async (req, res) => {
    const { query, maxResults, provider, apiKey } = req.body || {};
    if (typeof query !== 'string' || !query) {
        return res.status(400).json({ status: 'error', error: 'query is required' });
    }
    try {
        const result = await websearch(query, { maxResults, provider, apiKey });
        return res.json({ status: 'ok', ...result });
    } catch (err) {
        if (err instanceof WebsearchError) {
            const status = err.code === 'invalid_query' || err.code === 'query_too_long' || err.code === 'unknown_provider' || err.code === 'missing_key' ? 400 : 502;
            return res.status(status).json({ status: 'error', code: err.code, error: err.message });
        }
        return res.status(500).json({ status: 'error', error: err.message });
    }
});

// webfetch (C-6) — fetch a URL, strip HTML, cap at 5 MiB.
app.post('/api/local/webfetch', async (req, res) => {
    const { url, selector, maxBytes } = req.body || {};
    if (typeof url !== 'string' || !url) {
        return res.status(400).json({ status: 'error', error: 'url is required' });
    }
    try {
        const result = await webfetch(url, { selector, maxBytes });
        return res.json({ status: 'ok', ...result });
    } catch (err) {
        if (err instanceof WebfetchError) {
            const status = err.code === 'invalid_url' ? 400 : 502
            return res.status(status).json({ status: 'error', code: err.code, error: err.message });
        }
        return res.status(500).json({ status: 'error', error: err.message });
    }
});

// todowrite / todoread (C-8) — small in-memory TODO list. The Java
// backend is the authoritative planner; this store is the LLM's
// working scratchpad.
app.post('/api/local/todos', (req, res) => {
    const { items } = req.body || {};
    if (!Array.isArray(items)) {
        return res.status(400).json({ status: 'error', error: 'items must be an array' });
    }
    try {
        const out = todoWrite(items);
        return res.json({ status: 'ok', ...out });
    } catch (err) {
        return res.status(400).json({ status: 'error', error: err.message });
    }
});

app.get('/api/local/todos', (req, res) => {
    res.json(todoRead());
});

app.patch('/api/local/todos/:id', (req, res) => {
    const out = todoUpdate(req.params.id, req.body || {});
    if (!out) return res.status(404).json({ status: 'error', error: 'todo not found' });
    res.json({ status: 'ok', ...out });
});

app.delete('/api/local/todos', (req, res) => {
    res.json({ status: 'ok', ...todoClear() });
});

// question (C-8) — queue a question for the user. The Java backend
// calls `POST /api/local/questions` when the LLM wants clarification.
// The frontend polls `GET /api/local/questions/pending`, shows a
// dialog, and posts the answer back via
// `POST /api/local/questions/:id/answer`.
app.post('/api/local/questions', (req, res) => {
    const { question, options, default: defaultOpt, header } = req.body || {};
    try {
        const q = qCreate({ question, options, default: defaultOpt, header });
        return res.status(201).json({ status: 'ok', question: q });
    } catch (err) {
        return res.status(400).json({ status: 'error', error: err.message });
    }
});

app.get('/api/local/questions/pending', (req, res) => {
    res.json({ questions: qListPending() });
});

app.get('/api/local/questions', (req, res) => {
    res.json({ questions: qListAll() });
});

app.get('/api/local/questions/:id', (req, res) => {
    const q = qGet(req.params.id);
    if (!q) return res.status(404).json({ status: 'error', error: 'question not found' });
    res.json({ question: q });
});

app.post('/api/local/questions/:id/answer', (req, res) => {
    const { answer } = req.body || {};
    if (typeof answer !== 'string' && typeof answer !== 'number') {
        return res.status(400).json({ status: 'error', error: 'answer is required' });
    }
    const q = qAnswer(req.params.id, answer);
    if (!q) return res.status(404).json({ status: 'error', error: 'question not found or already answered' });
    res.json({ status: 'ok', question: q });
});

// ── Defender 排除项（客户端统一管理；读免提权、写需 UAC）──────────────────────
// 项目集来源：前端在设置/切换工作区时 POST /api/local/workspaces/register 显式登记，
// sidecar 持久化到 data/defender-workspaces.json。后端只发 __CMD__ 动作，排除哪些目录由这里自算。

/** 读现有排除列表。返回 {supported, exclusions, reason?, error?}；非 Windows/无 Defender 模块 → supported:false。 */
function readDefenderExclusions() {
    if (os.platform() !== 'win32') {
        return { supported: false, reason: 'not_windows', exclusions: [] };
    }
    try {
        const out = execFileSync('powershell', ['-NoProfile', '-Command', READ_EXCLUSIONS_SCRIPT], {
            encoding: 'utf-8', timeout: 15000, windowsHide: true, maxBuffer: 10 * 1024 * 1024,
        });
        return { supported: true, exclusions: parseExclusionsJson(out) };
    } catch (e) {
        return { supported: false, reason: 'defender_unavailable', error: e.message, exclusions: [] };
    }
}

// 只读：当前平台 / Defender 可用性 / 已登记项目是否已排除。
app.get('/api/local/defender/status', (req, res) => {
    const probe = readDefenderExclusions();
    const projects = loadProjects(DEFENDER_STORE);
    const payload = {
        platform: os.platform(),
        supported: probe.supported,
        reason: probe.reason || null,
        error: probe.error || null,
        exclusions: probe.exclusions,
        projects: projects.map((p) => ({
            path: p,
            excluded: probe.supported ? isCovered(p, probe.exclusions) : null,
        })),
    };
    res.json(payload);
});

// 登记一个（或一批）项目根。前端切换工作区时调用；幂等。
app.post('/api/local/workspaces/register', (req, res) => {
    const body = req.body || {};
    const incoming = [];
    if (typeof body.path === 'string' && body.path.trim()) incoming.push(body.path);
    if (Array.isArray(body.paths)) {
        for (const p of body.paths) if (typeof p === 'string' && p.trim()) incoming.push(p);
    }
    if (incoming.length === 0) {
        return res.status(400).json({ error: 'path is required' });
    }
    let projects = loadProjects(DEFENDER_STORE);
    for (const p of incoming) projects = registerProject(DEFENDER_STORE, p);
    res.json({ registered: incoming, projects });
});

// 由客户端自算"已登记但未排除"的集合 → 一次性提权批量加排除项 → 重新读取排除列表按事实判定。
app.post('/api/local/defender/ensure', (req, res) => {
    if (os.platform() !== 'win32') {
        return res.json({ ok: false, elevated: false, reason: 'not_windows' });
    }
    const body = req.body || {};
    if (Array.isArray(body.paths)) {
        for (const p of body.paths) if (typeof p === 'string' && p.trim()) registerProject(DEFENDER_STORE, p);
    }
    const projects = loadProjects(DEFENDER_STORE);
    if (projects.length === 0) {
        return res.json({ ok: false, elevated: false, reason: 'no_projects', message: '尚无已登记项目，请先选择工作区' });
    }
    const probe = readDefenderExclusions();
    if (!probe.supported) {
        return res.json({ ok: false, elevated: false, reason: probe.reason || 'defender_unavailable', error: probe.error || null });
    }
    const missing = missingProjects(projects, probe.exclusions);
    if (missing.length === 0) {
        return res.json({ ok: true, alreadyOk: true, elevated: false, requested: [], added: [], stillMissing: [], exclusions: probe.exclusions });
    }

    const tag = crypto.randomBytes(6).toString('hex');
    const tmpDir = os.tmpdir();
    const innerFile = path.join(tmpDir, `autobot-defender-add-${tag}.ps1`);
    const outerFile = path.join(tmpDir, `autobot-defender-elevate-${tag}.ps1`);
    const resultFile = path.join(tmpDir, `autobot-defender-result-${tag}.txt`);
    let spawnError = null;
    try {
        fs.writeFileSync(innerFile, buildAddScript(missing, resultFile), 'utf-8');
        fs.writeFileSync(outerFile, buildElevateScript(innerFile, resultFile), 'utf-8');
        execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', outerFile], {
            encoding: 'utf-8', timeout: 180000, windowsHide: true, maxBuffer: 10 * 1024 * 1024,
        });
    } catch (e) {
        // 用户取消 UAC / 超时 / 提权进程非零退出都到这里；真伪一律交给下面的重查判定。
        spawnError = e.message;
    }
    let resultMsg = null;
    try {
        if (fs.existsSync(resultFile)) resultMsg = fs.readFileSync(resultFile, 'utf-8').trim();
    } catch { /* 读不到就算了，重查才是判据 */ }

    const after = readDefenderExclusions();
    const stillMissing = after.supported ? missingProjects(projects, after.exclusions) : missing;
    const ok = after.supported && stillMissing.length === 0;
    const added = missing.filter((p) => !stillMissing.includes(p));
    let message = null;
    if (!ok) {
        if (resultMsg && resultMsg.startsWith('ERR:')) message = resultMsg.slice(4).trim();
        else message = spawnError || '未获管理员权限（可能取消了 UAC），排除项未生效';
    }
    try { fs.unlinkSync(innerFile); } catch { /* ignore */ }
    try { fs.unlinkSync(outerFile); } catch { /* ignore */ }
    try { fs.unlinkSync(resultFile); } catch { /* ignore */ }
    res.json({
        ok, alreadyOk: false, elevated: true,
        requested: missing, added, stillMissing,
        exclusions: after.exclusions,
        message,
    });
});

// autobot-monitor routes — manage the auto-healer subsystem
// ═══════════════════════════════════════════════════════════════════

// Effective enabled state: file wins, env var is the default.
function effectiveMonitorEnabled() {
  if (monitorConfig && typeof monitorConfig.enabled === 'boolean') return monitorConfig.enabled;
  return AUTOBOT_MONITOR_ENABLED;
}

if (AUTOBOT_MONITOR_ENABLED) {
  loadMonitorConfig();
  const { MonitorService } = await import('./src/monitor/index.js');
  const svc = new MonitorService({
    repoRoot: monitorConfig.repoRoot,
    logsDir: monitorConfig.logsDir,
    storePath: AUTOBOT_MONITOR_STORE,
    autoRestart: false,
    logger: console
  });
  svc.on('issue-created', i => console.log(`[Monitor] issue-created id=${i.id} fp=${i.fingerprint} kind=${i.kind}`));
  svc.on('issue-analyzing', i => console.log(`[Monitor] issue-analyzing id=${i.id}`));
  svc.on('issue-applying', i => console.log(`[Monitor] issue-applying id=${i.id}`));
  svc.on('issue-fixed', e => console.log(`[Monitor] issue-fixed id=${e.issue.id} branch=${e.branch}`));
  svc.on('issue-failed', e => console.log(`[Monitor] issue-failed id=${e.issue.id} error=${e.error}`));
  svc.on('review-requested', e => console.log(`[Monitor] review-requested id=${e.issue.id} reason=${e.reason}`));
  monitorService = svc;
  if (effectiveMonitorEnabled()) {
    svc.start().then(() => {
      console.log(`[Monitor] running. logs=${monitorConfig.logsDir}`);
      console.log(`[Monitor] store=${AUTOBOT_MONITOR_STORE}`);
    }).catch(e => {
      console.error(`[Monitor] failed to start: ${e.message}`);
    });
  } else {
    console.log(`[Monitor] module loaded but disabled (config enabled=false). Use POST /api/monitor/toggle to enable.`);
  }
}

// ── 前端 __CMD__ 调试日志（落盘，供排查"只看到步骤没有结论"）──
// 由浏览器端 appendLiveLog 转发到这里，追加写入 java-backend/logs/frontend.log。
app.post('/api/local/frontend-log', (req, res) => {
  const { line, sessionId } = req.body || {};
  if (!line) return res.json({ ok: false });
  try {
    const logsDir = path.join(AUTOBOT_REPO_ROOT, 'java-backend', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    fs.appendFileSync(
      path.join(logsDir, 'frontend.log'),
      `[${new Date().toISOString()}]${sessionId ? ` [${sessionId}]` : ''} ${line}\n`
    );
    return res.json({ ok: true });
  } catch (e) {
    console.warn('[FrontendLog] write failed', e.message);
    return res.json({ ok: false });
  }
});

app.get('/api/local/frontend-log', (req, res) => {
  try {
    const f = path.join(AUTOBOT_REPO_ROOT, 'java-backend', 'logs', 'frontend.log');
    if (!fs.existsSync(f)) return res.json({ ok: true, lines: [] });
    return res.json({ ok: true, lines: fs.readFileSync(f, 'utf-8').split('\n').filter(Boolean) });
  } catch (e) {
    return res.json({ ok: true, lines: [] });
  }
});

app.get('/api/monitor/status', (req, res) => {
  res.json({
    available: AUTOBOT_MONITOR_ENABLED,
    enabled: effectiveMonitorEnabled(),
    running: !!(monitorService && monitorService.running),
    autoRestart: monitorAutoRestart,
    repoRoot: monitorConfig?.repoRoot || AUTOBOT_REPO_ROOT,
    logsDir: monitorConfig?.logsDir || path.join(AUTOBOT_REPO_ROOT, 'java-backend', 'logs'),
    storePath: AUTOBOT_MONITOR_STORE,
    configPath: AUTOBOT_MONITOR_CONFIG
  });
});

app.get('/api/monitor/config', (req, res) => {
  res.json(monitorConfig || { repoRoot: AUTOBOT_REPO_ROOT, logsDir: path.join(AUTOBOT_REPO_ROOT, 'java-backend', 'logs') });
});

app.post('/api/monitor/config', async (req, res) => {
  if (!monitorService) return res.status(503).json({ error: 'monitor not running' });
  const { repoRoot, logsDir } = req.body || {};
  if (!repoRoot || typeof repoRoot !== 'string') {
    return res.status(400).json({ error: 'repoRoot is required' });
  }
  if (!fs.existsSync(repoRoot)) {
    return res.status(400).json({ error: `repoRoot does not exist: ${repoRoot}` });
  }
  const resolvedLogsDir = logsDir && typeof logsDir === 'string'
    ? logsDir
    : path.join(repoRoot, 'java-backend', 'logs');
  try {
    await monitorService.setRepoRoot(repoRoot, resolvedLogsDir);
    const cfg = { repoRoot, logsDir: resolvedLogsDir, updatedAt: new Date().toISOString() };
    saveMonitorConfig(cfg);
    res.json({ ok: true, config: cfg });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/monitor/config/reset', async (req, res) => {
  if (!monitorService) return res.status(503).json({ error: 'monitor not running' });
  try {
    // Reset to env-driven values (.env -> AUTOBOT_REPO_ROOT / AUTOBOT_LOGS_DIR)
    // rather than mutating the shared config file.
    await monitorService.setRepoRoot(AUTOBOT_REPO_ROOT, AUTOBOT_LOGS_DIR);
    loadMonitorConfig();
    res.json({ ok: true, config: monitorConfig });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/monitor/issues', (req, res) => {
  if (!monitorService) return res.status(503).json({ error: 'monitor not running' });
  res.json({ issues: monitorService.getIssues() });
});

app.get('/api/monitor/issues/:id', (req, res) => {
  if (!monitorService) return res.status(503).json({ error: 'monitor not running' });
  const issue = monitorService.getIssue(req.params.id);
  if (!issue) return res.status(404).json({ error: 'not found' });
  res.json(issue);
});

app.post('/api/monitor/issues/:id/ignore', (req, res) => {
  if (!monitorService) return res.status(503).json({ error: 'monitor not running' });
  const r = monitorService.ignoreIssue(req.params.id);
  if (!r || !r.ok) return res.status(404).json({ error: 'not found' });
  res.json({ ok: true, issue: r.issue });
});

app.post('/api/monitor/issues/:id/retry', (req, res) => {
  if (!monitorService) return res.status(503).json({ error: 'monitor not running' });
  const r = monitorService.retryIssue(req.params.id);
  if (!r) return res.status(400).json({ error: 'cannot retry (state or missing issue)' });
  res.json({ ok: true, issue: r });
});

app.post('/api/monitor/issues/:id/apply', async (req, res) => {
  if (!monitorService) return res.status(503).json({ error: 'monitor not running' });
  const r = await monitorService.applyReview(req.params.id);
  if (!r) return res.status(400).json({ error: 'cannot apply (state, missing issue, or no fix proposal)' });
  res.json({ ok: true, issue: r });
});

app.post('/api/monitor/issues/:id/reject', (req, res) => {
  if (!monitorService) return res.status(503).json({ error: 'monitor not running' });
  const r = monitorService.rejectReview(req.params.id);
  if (!r || !r.ok) return res.status(404).json({ error: 'not found' });
  res.json({ ok: true, issue: r.issue });
});

app.post('/api/monitor/auto-restart', (req, res) => {
  const enabled = !!req.body?.enabled;
  monitorAutoRestart = enabled;
  if (monitorService) monitorService.setAutoRestart(enabled);
  res.json({ ok: true, autoRestart: enabled });
});

app.post('/api/monitor/toggle', async (req, res) => {
  if (!monitorService) return res.status(503).json({ error: 'monitor module not loaded (set AUTOBOT_MONITOR=1)' });
  const enabled = !!req.body?.enabled;
  monitorConfig = { ...(monitorConfig || {}), enabled, updatedAt: new Date().toISOString() };
  saveMonitorConfig(monitorConfig);
  try {
    if (enabled && !monitorService.running) {
      await monitorService.start();
    } else if (!enabled && monitorService.running) {
      await monitorService.stop();
    }
    res.json({ ok: true, enabled, running: monitorService.running });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/monitor/test-trigger', async (req, res) => {
  if (!monitorService) return res.status(503).json({ error: 'monitor not running' });
  const { exceptionClass = 'java.lang.NullPointerException', message = 'test trigger from /api/monitor/test-trigger' } = req.body || {};
  const fp = `test_${Date.now()}`;
  const issue = monitorService.store.create({
    fingerprint: fp,
    kind: 'app_error',
    payload: {
      kind: 'app_error',
      fingerprint: fp,
      count: 3,
      exceptionClass,
      message,
      lastEvent: { kind: 'app_error', class: exceptionClass, message, ts: new Date().toISOString() }
    }
  });
  setImmediate(() => monitorService._processIssue(issue).catch(e => console.error(`[Monitor] test-trigger error: ${e.message}`)));
  res.json({ ok: true, issueId: issue.id });
});

// ── 端侧多角色开发（GameForge）─────────────────────────────────────────────
// 与 code 任务同级：只在本机客户端、且本机有代码能力时可用。
// 会话即一个 chat sessionId；同一会话同一时刻只允许一个运行。
//
// 每个角色都调用**本机 hermes**，模型由 hermes 自身配置决定，这里不配置模型。
// mode=cli（默认）走本机可执行文件；mode=http 仅用于本机已有 hermes serve；
// mode=mock 是显式联调开关（产出为演示模板）。
function gameForgeHermesConfig(body) {
  const override = body && typeof body.hermes === 'object' ? body.hermes : {};
  const mode = override.mode || process.env.AUTOBOT_GAMEFORGE_MODE || 'cli';
  return {
    mode,
    // 每个角色一次 hermes 调用；{session} 让同一角色沿用命名会话，进程退出但上下文保留。
    command: override.command || process.env.AUTOBOT_HERMES_COMMAND
      || 'hermes chat --in {project} {session} --query-file {prompt_file} -Q',
    apiUrl: override.apiUrl || process.env.AUTOBOT_HERMES_API_URL || '',
    apiKey: override.apiKey || process.env.AUTOBOT_HERMES_API_KEY || '',
    // 0 = 不按时间超时，只看 hermes 进程是否存活；需要墙钟兜底时显式设置。
    timeoutSec: Number(override.timeoutSec ?? process.env.AUTOBOT_HERMES_TIMEOUT_SEC ?? 0),
    // 每个角色一个命名会话（--continue），按项目目录隔离；首次调用自动创建并命名。
    sessionMode: override.sessionMode || process.env.AUTOBOT_HERMES_SESSION_MODE || 'role',
  };
}

app.post('/api/gameforge/sessions', (req, res) => {
  const body = req.body || {};
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const projectDir = typeof body.projectDir === 'string' ? body.projectDir.trim() : '';
  if (!sessionId) return res.status(400).json({ error: 'sessionId is required' });
  if (!projectDir) return res.status(400).json({ error: 'projectDir is required' });
  if (!fs.existsSync(projectDir)) return res.status(400).json({ error: `目录不存在: ${projectDir}` });

  try {
    const result = gameForgeManager.start({
      sessionId,
      projectDir,
      maxRounds: Math.min(Math.max(Number(body.maxRounds) || 3, 1), 10),
      objective: typeof body.objective === 'string' ? body.objective : '',
      title: typeof body.title === 'string' ? body.title : '',
      hermes: gameForgeHermesConfig(body),
      backend: { host: body.backendHost, token: body.token },
      // P0-3：默认由制作人直接下发计划，不阻塞等待确认；调用方显式传 true 才逐轮确认。
      requirePlanApproval: body.requirePlanApproval === true
        && body.autoApprove !== true
        && process.env.AUTOBOT_GAMEFORGE_AUTO_APPROVE !== '1',
      autoApprove: Boolean(body.autoApprove) || process.env.AUTOBOT_GAMEFORGE_AUTO_APPROVE === '1',
      // 规划默认由本机 hermes 制作人角色完成，不依赖服务端；需要时再切 server/auto。
      plannerMode: body.plannerMode || process.env.AUTOBOT_GAMEFORGE_PLANNER || 'local',
      // P0-5：每轮预算，可由调用方覆盖。
      maxTasksPerRound: Number(body.maxTasksPerRound) || undefined,
      maxRoleCallsPerRound: Number(body.maxRoleCallsPerRound) || undefined,
      maxCallsPerRolePerRound: Number(body.maxCallsPerRolePerRound) || undefined,
      // A/D：墙钟预算与并发角色数；不传则用编排器默认（3 小时 / 2 路）。
      wallBudgetSec: Number(body.wallBudgetSec) || undefined,
      maxConcurrentRolesPerRound: Number(body.maxConcurrentRolesPerRound) || undefined,
      // 轮次：默认由制作人决定收口，hardMaxRounds 仅作安全阀。
      roundLimitMode: body.roundLimitMode || undefined,
      hardMaxRounds: Number(body.hardMaxRounds) || undefined,
    });
    if (result.error) return res.status(409).json(result);
    console.log(`[GameForge] started run=${result.runId} session=${sessionId} project=${projectDir}`);
    return res.json({ status: 'success', ...result });
  } catch (err) {
    console.error('[GameForge] start failed:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

// 计划确认：approve（按原计划执行）/ edit（按编辑后的任务执行）/ skip（跳过本轮）/ cancel（终止运行）。
app.post('/api/gameforge/sessions/:id/plan-decision', (req, res) => {
  const { action, tasks } = req.body || {};
  const result = gameForgeManager.approvePlan(req.params.id, { action, tasks });
  if (!result.ok) return res.status(409).json(result);
  console.log(`[GameForge] plan decision action=${result.action} session=${req.params.id}`);
  return res.json({ status: 'success', ...result });
});

// ── 角色列表与角色设定（多角色开发右侧面板） ──────────────────────────────
// 角色元数据优先读项目级 .gameforge/role-pack.json；用户改动以项目级覆盖文件保存，启动编排时叠加。
app.get('/api/gameforge/roles', (req, res) => {
  const projectDir = typeof req.query.projectDir === 'string' ? req.query.projectDir.trim() : '';
  const hasDir = projectDir && fs.existsSync(projectDir) && fs.statSync(projectDir).isDirectory();
  try {
    const pack = RolePack.load('gamedev', { projectDir: hasDir ? projectDir : '' });
    if (hasDir) {
      applyRoleOverrides(pack, loadRoleOverrides(projectDir));
    }
    return res.json({
      status: 'success',
      pack: {
        id: pack.id,
        name: pack.name,
        description: pack.description,
        workflow: pack.workflow,
      },
      roles: pack.roleIds.map((id) => ({ ...pack.roles[id], charter: pack.charter(id) })),
    });
  } catch (err) {
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

app.post('/api/gameforge/roles', (req, res) => {
  const { projectDir, role } = req.body || {};
  const dir = typeof projectDir === 'string' ? projectDir.trim() : '';
  if (!dir) return res.status(400).json({ status: 'error', message: 'projectDir is required' });
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return res.status(400).json({ status: 'error', message: `项目目录不存在: ${dir}` });
  }
  try {
    const saved = saveRoleOverride(dir, role || {});
    console.log(`[GameForge] role override saved: ${saved.role.id} project=${dir}`);
    return res.json({ status: 'success', role: saved.role, charter: saved.charter });
  } catch (err) {
    const code = err instanceof RolePackError ? 400 : 500;
    return res.status(code).json({ status: 'error', message: err.message });
  }
});

app.get('/api/gameforge/sessions/:id', (req, res) => {
  const snapshot = gameForgeManager.snapshot(req.params.id);
  if (!snapshot) return res.status(404).json({ error: 'run not found' });
  res.json(snapshot);
});

// SSE：先回放已产生的事件，再推送后续事件；运行结束后自动收尾。
app.get('/api/gameforge/sessions/:id/events', (req, res) => {
  const { id } = req.params;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');

  let closed = false;
  const send = (event) => {
    if (closed) return;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  const unsubscribe = gameForgeManager.subscribe(id, send, { replay: req.query.replay !== '0' });
  if (!unsubscribe) {
    send({ type: 'error', message: 'run not found', fatal: true });
    res.end();
    return;
  }

  const heartbeat = setInterval(() => {
    if (!closed) res.write(': ping\n\n');
  }, 15000);

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    unsubscribe();
    try { res.end(); } catch { /* ignore */ }
  };
  req.on('close', cleanup);
  req.on('aborted', cleanup);

  // 运行已结束的会话：回放完就关，避免挂住一个永远没有新事件的连接。
  const info = gameForgeManager.get(id);
  if (info && info.status !== 'running') {
    setTimeout(cleanup, 50);
  }
});

app.post('/api/gameforge/sessions/:id/stop', (req, res) => {
  const result = gameForgeManager.stop(req.params.id);
  res.json(result);
});

// P3-2 续跑：复用该项目最近一次运行的 run 目录，从 backlog 接着跑。
app.post('/api/gameforge/sessions/:id/resume', (req, res) => {
  const body = req.body || {};
  const projectDir = typeof body.projectDir === 'string' ? body.projectDir.trim() : '';
  if (!projectDir) return res.status(400).json({ error: 'projectDir is required' });
  if (!fs.existsSync(projectDir)) return res.status(400).json({ error: `目录不存在: ${projectDir}` });
  try {
    const result = gameForgeManager.resume({
      sessionId: req.params.id,
      projectDir,
      maxRounds: Math.min(Math.max(Number(body.maxRounds) || 3, 1), 10),
      objective: typeof body.objective === 'string' ? body.objective : '',
      title: typeof body.title === 'string' ? body.title : '',
      hermes: gameForgeHermesConfig(body),
      backend: { host: body.backendHost, token: body.token },
      plannerMode: body.plannerMode || process.env.AUTOBOT_GAMEFORGE_PLANNER || 'local',
      maxTasksPerRound: Number(body.maxTasksPerRound) || undefined,
      maxCallsPerRolePerRound: Number(body.maxCallsPerRolePerRound) || undefined,
      wallBudgetSec: Number(body.wallBudgetSec) || undefined,
      maxConcurrentRolesPerRound: Number(body.maxConcurrentRolesPerRound) || undefined,
      roundLimitMode: body.roundLimitMode || undefined,
      hardMaxRounds: Number(body.hardMaxRounds) || undefined,
    });
    if (result.error) return res.status(409).json(result);
    console.log(`[GameForge] resumed run=${result.runId} session=${req.params.id}`);
    return res.json({ status: 'success', ...result });
  } catch (err) {
    console.error('[GameForge] resume failed:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

// 提供 React 编译后的静态文件服务
// BUT only for GET requests, not for POST API routes!
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.url.startsWith('/api/')) {
    express.static(path.join(__dirname, 'dist'))(req, res, next);
  } else {
    next();
  }
});

// 添加通配符路由以支持 React Router，并将此路由放在所有 API 路由之后
app.get(/(.*)/, (req, res, next) => {
  if (req.method === 'GET' && !req.url.startsWith('/api/')) {
    if (req.url.startsWith('/assets/') || req.url.match(/\.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$/)) {
      res.status(404).send('Not Found');
    } else {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    }
  } else {
    next();
  }
});

// 捕获所有路由，返回 index.html 以支持 SPA 路由
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.url.startsWith('/api/')) {
    if (req.url.startsWith('/assets/') || req.url.match(/\.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$/)) {
      res.status(404).send('Not Found');
    } else {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    }
  } else {
    res.status(404).json({ error: 'Not Found' });
  }
});

app.listen(PORT, '0.0.0.0', () => {
    const url = `http://localhost:${PORT}`;
    console.log(`=========================================`);
    console.log(`AutoBot Standalone Client is running!`);
    console.log(`Local Web UI: ${url}`);
    console.log(`Local Agent API: ${url}/api/local/*`);
    console.log(`=========================================`);
    if (process.env.AUTOBOT_ELECTRON !== '1' && process.env.NO_OPEN !== '1' && process.env.CI !== 'true') {
        open(url);
    }
});
