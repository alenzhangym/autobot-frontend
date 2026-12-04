import React, { useState, useEffect, useCallback } from 'react'
import {
  Layout, Table, Button, Modal, Form, Input, InputNumber, Select, DatePicker, Space,
  message, Tag, Drawer, Descriptions, Popconfirm, Alert, Upload, Switch, Tabs, Card, Row, Col
} from 'antd'
import {
  PlusOutlined, ReloadOutlined, EyeOutlined, CheckOutlined, CloseOutlined,
  DeleteOutlined, EditOutlined, UploadOutlined, DownloadOutlined
} from '@ant-design/icons'
import dayjs from 'dayjs'
import api from './auth'
import { isSuperAdmin as isSuperAdminFn, isCompanyAdmin } from './utils/permissions.js'

const { Content } = Layout
const { RangePicker } = DatePicker

const STATUS_MAP = {
  DRAFT:            { label: '草稿', color: 'blue' },
  PENDING_APPROVAL: { label: '待审批', color: 'orange' },
  APPROVED:         { label: '已批准', color: 'green' },
  REJECTED:         { label: '已驳回', color: 'red' },
  CANCELLED:        { label: '已作废', color: 'default' },
}
const STATUS_OPTIONS = Object.entries(STATUS_MAP).map(([v, m]) => ({ value: v, label: m.label }))

const money = v => v == null ? '-' : Number(v).toFixed(2)

export default function ReturnOrderManagement({ user, companies = [] }) {
  const isSuperAdmin = isSuperAdminFn(user)
  const admin = isCompanyAdmin(user)
  const effectiveCompanyId = isSuperAdmin ? null : user?.companyId

  const [orders, setOrders] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [loading, setLoading] = useState(false)
  const [filters, setFilters] = useState({ status: null, keyword: '', outboundNumber: '', model: '', range: null })

  const [customers, setCustomers] = useState([])
  const [parts, setParts] = useState([])

  const [createOpen, setCreateOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form] = Form.useForm()
  const [noSource, setNoSource] = useState(false)
  const [outboundOptions, setOutboundOptions] = useState([])
  const [outboundKeyword, setOutboundKeyword] = useState('')
  const [selectedOutbound, setSelectedOutbound] = useState(null)
  const [eligibleLines, setEligibleLines] = useState([])
  const [manualItems, setManualItems] = useState([])
  const [saving, setSaving] = useState(false)

  const [detailOpen, setDetailOpen] = useState(false)
  const [detail, setDetail] = useState(null)

  const [rejectOpen, setRejectOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [acting, setActing] = useState(null)
  const [reason, setReason] = useState('')

  // ── Import state ──
  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importFile, setImportFile] = useState(null)
  const [importDryRun, setImportDryRun] = useState(true)
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState(null)

  const companyParams = () => (isSuperAdmin && effectiveCompanyId ? { companyId: effectiveCompanyId } : {})

  const fetchOrders = useCallback(async () => {
    setLoading(true)
    try {
      const params = {
        page, size: pageSize,
        status: filters.status || undefined,
        keyword: filters.keyword || undefined,
        outboundNumber: filters.outboundNumber || undefined,
        model: filters.model || undefined,
        dateFrom: filters.range?.[0]?.format('YYYY-MM-DD'),
        dateTo: filters.range?.[1]?.format('YYYY-MM-DD'),
        ...companyParams(),
      }
      const res = await api.get('/erp/return-orders', { params })
      setOrders(res.data.data || [])
      setTotal(res.data.count || 0)
    } catch (e) {
      message.error('加载退货单失败: ' + (e.response?.data?.error || e.message))
    } finally { setLoading(false) }
  }, [page, pageSize, filters, effectiveCompanyId, isSuperAdmin])

  useEffect(() => { fetchOrders() }, [fetchOrders])

  useEffect(() => {
    (async () => {
      try {
        const [cRes, pRes] = await Promise.all([
          api.get('/erp/customers/all', { params: companyParams() }),
          api.get('/erp/parts', { params: { ...companyParams(), size: 999 } }),
        ])
        const cd = cRes.data?.data || cRes.data || []
        const pd = pRes.data?.data || pRes.data || []
        setCustomers(Array.isArray(cd) ? cd : (cd.customers || []))
        setParts(Array.isArray(pd) ? pd : (pd.parts || []))
      } catch (e) { /* ignore */ }
    })()
  }, [effectiveCompanyId])

  // ── 新建 / 编辑 ──
  const resetCreate = () => {
    form.resetFields()
    form.setFieldsValue({ returnDate: dayjs() })
    setEditingId(null)
    setNoSource(false)
    setSelectedOutbound(null)
    setOutboundOptions([])
    setOutboundKeyword('')
    setEligibleLines([])
    setManualItems([])
  }

  const openCreate = () => { resetCreate(); setCreateOpen(true) }

  const searchOutbound = async () => {
    if (!outboundKeyword.trim()) { message.warning('请输入原出库单号关键词'); return }
    try {
      const res = await api.get('/erp/outbound-orders', {
        params: { keyword: outboundKeyword.trim(), size: 20, status: 'SHIPPED', ...companyParams() },
      })
      setOutboundOptions(res.data.orders || [])
    } catch (e) { message.error('查询出库单失败') }
  }

  const selectOutbound = async (outboundOrderId) => {
    setSelectedOutbound(outboundOrderId)
    setEligibleLines([])
    if (!outboundOrderId) return
    try {
      const res = await api.get('/erp/return-orders/eligible-lines', {
        params: { outboundOrderId, ...companyParams() },
      })
      const data = res.data || {}
      setSelectedOutbound(data.outboundOrderId)
      form.setFieldsValue({ customerId: data.customerId })
      setEligibleLines((data.items || []).map(it => ({ ...it, returnQty: 0 })))
    } catch (e) {
      message.error('加载可退明细失败: ' + (e.response?.data?.error || e.message))
    }
  }

  const updateLineQty = (idx, val) => {
    setEligibleLines(prev => prev.map((it, i) => i === idx ? { ...it, returnQty: val } : it))
  }

  const addManualItem = () => setManualItems(prev => [...prev, { key: Date.now(), partId: null, returnQty: null, unitPrice: null, taxInclusiveUnitPrice: null }])
  const removeManualItem = (key) => setManualItems(prev => prev.filter(it => it.key !== key))
  const updateManualItem = (key, field, value) =>
    setManualItems(prev => prev.map(it => it.key === key ? { ...it, [field]: value } : it))

  const submitCreate = async () => {
    try {
      const values = await form.validateFields()
      let items = []
      if (noSource) {
        items = manualItems.filter(it => it.partId && it.returnQty > 0).map(it => ({
          partId: it.partId,
          returnQty: it.returnQty,
          unitPrice: it.unitPrice,
          taxInclusiveUnitPrice: it.taxInclusiveUnitPrice,
        }))
      } else {
        items = eligibleLines.filter(it => it.returnQty > 0).map(it => ({
          outboundItemIndex: it.outboundItemIndex,
          returnQty: it.returnQty,
          partId: it.partId,
          inventoryId: it.inventoryId,
          salesId: it.salesId,
          salesItemId: it.salesItemId,
          unitPrice: it.unitPrice,
          taxInclusiveUnitPrice: it.taxInclusiveUnitPrice,
        }))
      }
      if (items.length === 0) { message.warning('请填写至少一行退货数量'); return }
      const payload = {
        customerId: values.customerId,
        returnDate: values.returnDate?.format('YYYY-MM-DD'),
        outboundOrderId: noSource ? null : selectedOutbound,
        reason: values.reason,
        notes: values.notes,
        items,
      }
      setSaving(true)
      if (editingId) {
        await api.put(`/erp/return-orders/${editingId}`, payload, { params: companyParams() })
        message.success('退货单已更新')
      } else {
        await api.post('/erp/return-orders', payload, { params: companyParams() })
        message.success('退货单已保存为草稿')
      }
      setCreateOpen(false)
      fetchOrders()
    } catch (e) {
      if (e?.errorFields) return
      message.error('保存失败: ' + (e.response?.data?.error || e.message))
    } finally { setSaving(false) }
  }

  const openEdit = async (record) => {
    try {
      const res = await api.get(`/erp/return-orders/${record.returnId}`, { params: companyParams() })
      const data = res.data || {}
      const order = data.order || {}
      resetCreate()
      setEditingId(record.returnId)
      setNoSource(order.sourceType === 'NO_SOURCE')
      form.setFieldsValue({
        customerId: order.customerId,
        returnDate: order.returnDate ? dayjs(order.returnDate) : dayjs(),
        reason: order.reason,
        notes: order.notes,
      })
      const items = data.items || []
      if (order.sourceType === 'NO_SOURCE') {
        setManualItems(items.map(it => ({
          key: it.itemId, partId: it.partId, returnQty: it.returnQty,
          unitPrice: it.unitPrice, taxInclusiveUnitPrice: it.taxInclusiveUnitPrice,
        })))
      } else {
        setSelectedOutbound(order.outboundOrderId)
        setEligibleLines(items.map(it => ({
          outboundOrderId: it.outboundOrderId,
          outboundItemIndex: it.outboundItemIndex,
          partId: it.partId,
          userPartModel: it.userPartModel,
          customerPartNo: it.customerPartNo,
          originalQty: it.originalQty,
          returnedQty: it.returnedQty,
          availableQty: it.availableQty,
          unitPrice: it.unitPrice,
          taxInclusiveUnitPrice: it.taxInclusiveUnitPrice,
          inventoryId: it.inventoryId,
          salesId: it.salesId,
          salesItemId: it.salesItemId,
          returnQty: it.returnQty,
        })))
      }
      setCreateOpen(true)
    } catch (e) { message.error('加载退货单详情失败') }
  }

  // ── 详情 / 审批 ──
  const openDetail = async (record) => {
    try {
      const res = await api.get(`/erp/return-orders/${record.returnId}`, { params: companyParams() })
      setDetail(res.data)
      setDetailOpen(true)
    } catch (e) { message.error('加载详情失败') }
  }

  const doAction = async (record, action, extra = {}) => {
    setActing(record.returnId)
    try {
      await api.post(`/erp/return-orders/${record.returnId}/${action}`, extra, { params: companyParams() })
      message.success('操作成功')
      setRejectOpen(false); setCancelOpen(false); setReason('')
      fetchOrders()
      if (detailOpen && detail?.order?.returnId === record.returnId) openDetail(record)
    } catch (e) {
      message.error('操作失败: ' + (e.response?.data?.error || e.message))
    } finally { setActing(null) }
  }

  const submitRecord = async (record) => {
    setActing(record.returnId)
    try {
      await api.post(`/erp/return-orders/${record.returnId}/submit`, {}, { params: companyParams() })
      message.success('已提交审批')
      fetchOrders()
    } catch (e) { message.error('提交失败: ' + (e.response?.data?.error || e.message)) }
    finally { setActing(null) }
  }

  const deleteRecord = async (record) => {
    try {
      await api.delete(`/erp/return-orders/${record.returnId}`, { params: companyParams() })
      message.success('已删除')
      fetchOrders()
    } catch (e) { message.error('删除失败: ' + (e.response?.data?.error || e.message)) }
  }

  // ── 导入 ──
  const openImport = () => { setImportOpen(true); setImportText(''); setImportFile(null); setImportResult(null); setImportDryRun(true) }

  const runImport = async () => {
    if (!importText.trim() && !importFile) { message.warning('请上传文件或粘贴内容'); return }
    setImporting(true); setImportResult(null)
    try {
      let res
      if (importText.trim()) {
        res = await api.post('/erp/return-orders/import', { text: importText, dryRun: importDryRun }, { params: companyParams() })
      } else {
        const fd = new FormData()
        fd.append('file', importFile)
        fd.append('dryRun', String(importDryRun))
        res = await api.post('/erp/return-orders/import-file', fd, {
          headers: { 'Content-Type': 'multipart/form-data' }, params: companyParams(),
        })
      }
      setImportResult(res.data || {})
      if (!importDryRun) fetchOrders()
    } catch (e) {
      message.error('导入失败: ' + (e.response?.data?.error || e.message))
    } finally { setImporting(false) }
  }

  const exportOrders = async () => {
    try {
      const res = await api.get('/erp/return-orders/export', {
        params: {
          status: filters.status || undefined,
          keyword: filters.keyword || undefined,
          outboundNumber: filters.outboundNumber || undefined,
          model: filters.model || undefined,
          dateFrom: filters.range?.[0]?.format('YYYY-MM-DD'),
          dateTo: filters.range?.[1]?.format('YYYY-MM-DD'),
          ...companyParams(),
        },
        responseType: 'blob',
      })
      const url = window.URL.createObjectURL(new Blob([res.data]))
      const a = document.createElement('a')
      a.href = url; a.download = '退货单列表.csv'; a.click()
      window.URL.revokeObjectURL(url)
    } catch (e) { message.error('导出失败') }
  }

  const downloadTemplate = async () => {
    try {
      const res = await api.get('/erp/return-orders/template', { responseType: 'blob', params: companyParams() })
      const url = window.URL.createObjectURL(new Blob([res.data]))
      const a = document.createElement('a')
      a.href = url; a.download = '退货单导入模板.csv'; a.click()
      window.URL.revokeObjectURL(url)
    } catch (e) { message.error('下载模板失败') }
  }

  const columns = [
    { title: '退货单号', dataIndex: 'returnNumber', width: 170 },
    { title: '客户', dataIndex: 'customerName', width: 150, render: v => v || '-' },
    { title: '原出库单', dataIndex: 'outboundOrderNumber', width: 190, render: v => v || '无单退货' },
    { title: '退货日期', dataIndex: 'returnDate', width: 110, render: v => v?.substring(0, 10) },
    { title: '数量', dataIndex: 'totalQty', width: 90, align: 'right' },
    { title: '金额', dataIndex: 'totalAmount', width: 100, align: 'right', render: money },
    {
      title: '状态', dataIndex: 'status', width: 100,
      render: v => { const m = STATUS_MAP[v] || { label: v, color: 'default' }; return <Tag color={m.color}>{m.label}</Tag> },
    },
    { title: '制单人', dataIndex: 'createdByName', width: 100, render: v => v || '-' },
    { title: '审批人', dataIndex: 'approvedByName', width: 100, render: v => v || '-' },
    {
      title: '操作', key: 'actions', width: 260, fixed: 'right',
      render: (_, r) => (
        <Space size={4}>
          <Button size="small" icon={<EyeOutlined />} onClick={() => openDetail(r)}>详情</Button>
          {(r.status === 'DRAFT' || r.status === 'REJECTED') && (
            <>
              <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(r)}>编辑</Button>
              <Button size="small" type="primary" onClick={() => submitRecord(r)} loading={acting === r.returnId}>提交</Button>
            </>
          )}
          {r.status === 'PENDING_APPROVAL' && admin && (
            <>
              <Popconfirm title="批准后将回补库存、回退销售单已出数量并生成红字对账单，是否继续？"
                onConfirm={() => doAction(r, 'approve')} okText="批准" cancelText="取消">
                <Button size="small" type="primary" icon={<CheckOutlined />} loading={acting === r.returnId}>批准</Button>
              </Popconfirm>
              <Button size="small" danger onClick={() => { setActing(r.returnId); setReason(''); setRejectOpen(true) }}>驳回</Button>
            </>
          )}
          {r.status === 'APPROVED' && admin && (
            <Button size="small" danger onClick={() => { setActing(r.returnId); setReason(''); setCancelOpen(true) }}>作废</Button>
          )}
          {r.status === 'DRAFT' && (
            <Popconfirm title="确认删除该退货草稿？" onConfirm={() => deleteRecord(r)} okText="删除" cancelText="取消">
              <Button size="small" danger icon={<DeleteOutlined />} />
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ]

  const lineColumns = [
    { title: '物料型号', dataIndex: 'userPartModel', width: 180 },
    { title: '客户料号', dataIndex: 'customerPartNo', width: 130, render: v => v || '-' },
    { title: '原出库', dataIndex: 'originalQty', width: 90, align: 'right' },
    { title: '已退', dataIndex: 'returnedQty', width: 80, align: 'right' },
    { title: '可退', dataIndex: 'availableQty', width: 80, align: 'right' },
    { title: '含税单价', dataIndex: 'taxInclusiveUnitPrice', width: 100, align: 'right', render: money },
    {
      title: '本次退货', dataIndex: 'returnQty', width: 120,
      render: (v, _, idx) => (
        <InputNumber min={0} max={eligibleLines[idx]?.availableQty || 0} value={v}
          onChange={val => updateLineQty(idx, val || 0)} style={{ width: '100%' }} />
      ),
    },
  ]

  return (
    <Layout style={{ background: '#0d1117', height: '100%', overflow: 'auto' }}>
      <Content style={{ padding: 16 }}>
        <Row justify="space-between" align="middle" style={{ marginBottom: 12 }}>
          <Col><h2 style={{ color: '#e3e3e3', margin: 0 }}>退货单管理</h2></Col>
          <Col>
            <Space>
              <Button icon={<UploadOutlined />} onClick={openImport}>导入</Button>
              <Button icon={<DownloadOutlined />} onClick={exportOrders}>导出</Button>
              <Button icon={<DownloadOutlined />} onClick={downloadTemplate}>模板</Button>
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建退货单</Button>
              <Button icon={<ReloadOutlined />} onClick={fetchOrders}>刷新</Button>
            </Space>
          </Col>
        </Row>

        <Card size="small" style={{ marginBottom: 12, background: '#111', borderColor: '#1f1f1f' }}>
          <Space wrap>
            <Select allowClear placeholder="状态" style={{ width: 130 }} options={STATUS_OPTIONS}
              value={filters.status} onChange={v => { setFilters(f => ({ ...f, status: v })); setPage(1) }} />
            <Input allowClear placeholder="退货单号/客户/备注" style={{ width: 200 }}
              value={filters.keyword} onChange={e => { setFilters(f => ({ ...f, keyword: e.target.value })); setPage(1) }} />
            <Input allowClear placeholder="原出库单号" style={{ width: 180 }}
              value={filters.outboundNumber} onChange={e => { setFilters(f => ({ ...f, outboundNumber: e.target.value })); setPage(1) }} />
            <Input allowClear placeholder="物料型号" style={{ width: 160 }}
              value={filters.model} onChange={e => { setFilters(f => ({ ...f, model: e.target.value })); setPage(1) }} />
            <RangePicker value={filters.range} onChange={v => { setFilters(f => ({ ...f, range: v })); setPage(1) }} />
          </Space>
        </Card>

        <Table
          rowKey="returnId" size="small" loading={loading} columns={columns} dataSource={orders}
          scroll={{ x: 1400 }}
          pagination={{
            current: page, pageSize, total, showSizeChanger: true,
            onChange: (p, s) => { setPage(p); setPageSize(s) },
            showTotal: t => `共 ${t} 条`,
          }}
        />
      </Content>

      {/* 新建 / 编辑 */}
      <Modal title={editingId ? '编辑退货单' : '新建退货单'} open={createOpen} width={900}
        onCancel={() => setCreateOpen(false)} onOk={submitCreate} confirmLoading={saving}
        okText="保存草稿" cancelText="取消">
        <Form form={form} layout="vertical" style={{ marginTop: 8 }}>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="customerId" label="客户" rules={[{ required: true, message: '请选择客户' }]}>
                <Select showSearch optionFilterProp="label" placeholder="选择客户"
                  options={customers.map(c => ({ value: c.id, label: c.name }))} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="returnDate" label="退货日期" rules={[{ required: true, message: '请选择退货日期' }]}>
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="无原出库单退货">
                <Switch checked={noSource} onChange={v => { setNoSource(v); setSelectedOutbound(null); setEligibleLines([]) }} />
              </Form.Item>
            </Col>
          </Row>
          {!noSource && (
            <Card size="small" style={{ marginBottom: 12, background: '#111', borderColor: '#1f1f1f' }}>
              <Space style={{ marginBottom: 8 }}>
                <Input placeholder="输入原出库单号关键词" style={{ width: 260 }} value={outboundKeyword}
                  onChange={e => setOutboundKeyword(e.target.value)} onPressEnter={searchOutbound} />
                <Button onClick={searchOutbound}>查询出库单</Button>
                <Select placeholder="选择原出库单" style={{ width: 360 }} value={selectedOutbound}
                  onChange={selectOutbound}
                  options={outboundOptions.map(o => ({
                    value: o.orderId,
                    label: `${o.orderNumber} / ${o.customerName || o.customerId || ''} / ${o.status}`,
                  }))} />
              </Space>
              <Table rowKey="outboundItemIndex" size="small" pagination={false} columns={lineColumns}
                dataSource={eligibleLines} />
            </Card>
          )}
          {noSource && (
            <Card size="small" style={{ marginBottom: 12, background: '#111', borderColor: '#1f1f1f' }}>
              <Space style={{ marginBottom: 8 }}>
                <Button icon={<PlusOutlined />} onClick={addManualItem}>添加物料行</Button>
              </Space>
              <Table rowKey="key" size="small" pagination={false} dataSource={manualItems}
                columns={[
                  {
                    title: '物料型号', dataIndex: 'partId', width: 260,
                    render: (v, r) => (
                      <Select showSearch optionFilterProp="label" style={{ width: '100%' }} value={v}
                        placeholder="选择物料"
                        onChange={val => updateManualItem(r.key, 'partId', val)}
                        options={parts.map(p => ({ value: p.partId, label: p.userPartModel }))} />
                    ),
                  },
                  {
                    title: '退货数量', dataIndex: 'returnQty', width: 120,
                    render: (v, r) => <InputNumber min={1} value={v} style={{ width: '100%' }}
                      onChange={val => updateManualItem(r.key, 'returnQty', val)} />,
                  },
                  {
                    title: '含税单价', dataIndex: 'taxInclusiveUnitPrice', width: 120,
                    render: (v, r) => <InputNumber min={0} value={v} style={{ width: '100%' }}
                      onChange={val => updateManualItem(r.key, 'taxInclusiveUnitPrice', val)} />,
                  },
                  {
                    title: '单价', dataIndex: 'unitPrice', width: 120,
                    render: (v, r) => <InputNumber min={0} value={v} style={{ width: '100%' }}
                      onChange={val => updateManualItem(r.key, 'unitPrice', val)} />,
                  },
                  {
                    title: '', key: 'op', width: 60,
                    render: (_, r) => <Button danger size="small" onClick={() => removeManualItem(r.key)}>删除</Button>,
                  },
                ]} />
            </Card>
          )}
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="reason" label="退货原因">
                <Input placeholder="如：来料不良 / 客户取消订单 / 多发退回" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="notes" label="备注">
                <Input placeholder="备注" />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* 详情 */}
      <Drawer title="退货单详情" open={detailOpen} width={860} onClose={() => setDetailOpen(false)}>
        {detail?.order && (
          <>
            <Descriptions size="small" bordered column={2} style={{ marginBottom: 12 }}>
              <Descriptions.Item label="退货单号">{detail.order.returnNumber}</Descriptions.Item>
              <Descriptions.Item label="状态">
                {(() => { const m = STATUS_MAP[detail.order.status] || {}; return <Tag color={m.color}>{m.label || detail.order.status}</Tag> })()}
              </Descriptions.Item>
              <Descriptions.Item label="客户">{detail.order.customerName || detail.order.customerId}</Descriptions.Item>
              <Descriptions.Item label="退货日期">{detail.order.returnDate?.substring(0, 10)}</Descriptions.Item>
              <Descriptions.Item label="原出库单">{detail.order.outboundOrderNumber || '无单退货'}</Descriptions.Item>
              <Descriptions.Item label="金额">{money(detail.order.totalAmount)}</Descriptions.Item>
              <Descriptions.Item label="原因">{detail.order.reason || '-'}</Descriptions.Item>
              <Descriptions.Item label="备注">{detail.order.notes || '-'}</Descriptions.Item>
              <Descriptions.Item label="驳回原因">{detail.order.rejectReason || '-'}</Descriptions.Item>
              <Descriptions.Item label="作废原因">{detail.order.cancelReason || '-'}</Descriptions.Item>
            </Descriptions>
            <Table rowKey="itemId" size="small" pagination={false}
              dataSource={detail.items || []}
              columns={[
                { title: '物料型号', dataIndex: 'userPartModel', width: 180 },
                { title: '客户料号', dataIndex: 'customerPartNo', width: 130, render: v => v || '-' },
                { title: '原出库', dataIndex: 'originalQty', width: 90, align: 'right', render: v => v ?? '-' },
                { title: '已退', dataIndex: 'returnedQty', width: 80, align: 'right', render: v => v ?? '-' },
                { title: '可退', dataIndex: 'availableQty', width: 80, align: 'right', render: v => v ?? '-' },
                { title: '本次退货', dataIndex: 'returnQty', width: 100, align: 'right' },
                { title: '含税单价', dataIndex: 'taxInclusiveUnitPrice', width: 100, align: 'right', render: money },
                { title: '小计', dataIndex: 'totalPrice', width: 100, align: 'right', render: money },
              ]} />
          </>
        )}
      </Drawer>

      {/* 驳回 */}
      <Modal title="驳回退货单" open={rejectOpen} onCancel={() => setRejectOpen(false)}
        onOk={() => doAction({ returnId: acting }, 'reject', { reason })} confirmLoading={!!acting}
        okText="确认驳回" okButtonProps={{ danger: true }}>
        <Input.TextArea rows={3} placeholder="请输入驳回原因（必填）" value={reason} onChange={e => setReason(e.target.value)} />
      </Modal>

      {/* 作废 */}
      <Modal title="作废已批准退货单" open={cancelOpen} onCancel={() => setCancelOpen(false)}
        onOk={() => doAction({ returnId: acting }, 'cancel', { reason })} confirmLoading={!!acting}
        okText="确认作废" okButtonProps={{ danger: true }}>
        <Alert type="warning" showIcon style={{ marginBottom: 12 }}
          message="作废将逆向回滚：扣回已回补库存、恢复销售单已出数量、清理红字对账单。库存不足时作废会失败。" />
        <Input.TextArea rows={3} placeholder="作废原因（可选）" value={reason} onChange={e => setReason(e.target.value)} />
      </Modal>

      {/* 导入 */}
      <Modal title="导入退货单" open={importOpen} width={760} onCancel={() => setImportOpen(false)}
        footer={[
          <Button key="close" onClick={() => setImportOpen(false)}>关闭</Button>,
          <Button key="import" type="primary" loading={importing} icon={<UploadOutlined />} onClick={runImport}>
            {importDryRun ? '校验预览' : '确认导入'}
          </Button>,
        ]}>
        <Alert type="info" showIcon style={{ marginBottom: 12 }}
          message="支持 Excel / CSV / 粘贴文本。导入后生成待审批退货单，需管理员批准才生效。"
          description="模板列：退货日期、客户名称、原出库单号、销售单号、客户料号、物料型号、退货数量、含税单价、退货原因、备注" />
        <Space style={{ marginBottom: 8 }}>
          <Switch checkedChildren="仅校验" unCheckedChildren="直接导入" checked={importDryRun}
            onChange={setImportDryRun} />
          <Button size="small" icon={<DownloadOutlined />} onClick={downloadTemplate}>下载模板</Button>
        </Space>
        <Tabs items={[
          {
            key: 'file', label: '上传文件',
            children: (
              <Upload beforeUpload={f => { setImportFile(f); return false }} maxCount={1}
                fileList={importFile ? [importFile] : []} onRemove={() => setImportFile(null)}>
                <Button icon={<UploadOutlined />}>选择 Excel / CSV 文件</Button>
              </Upload>
            ),
          },
          {
            key: 'text', label: '粘贴文本',
            children: (
              <Input.TextArea rows={6} value={importText} onChange={e => setImportText(e.target.value)}
                placeholder={'退货日期\t客户名称\t原出库单号\t销售单号\t客户料号\t物料型号\t退货数量\t含税单价\t退货原因\t备注'} />
            ),
          },
        ]} />
        {importResult && (
          <Card size="small" style={{ marginTop: 12, background: '#111', borderColor: '#1f1f1f' }}>
            <Space direction="vertical" style={{ width: '100%' }}>
              <span style={{ color: '#e3e3e3' }}>
                共 {importResult.totalRows || 0} 行，成功 {importResult.validRows || 0} 行，
                失败 {(importResult.failedRows || []).length} 行，
                生成退货单 {importResult.createdOrders || 0} 张
                {importResult.dryRun ? '（仅校验，未落库）' : '（已生成待审批退货单）'}
              </span>
              {(importResult.failedRows || []).length > 0 && (
                <Table size="small" rowKey="row" pagination={false}
                  dataSource={importResult.failedRows}
                  columns={[
                    { title: '行号', dataIndex: 'row', width: 70 },
                    { title: '失败原因', dataIndex: 'error' },
                  ]} />
              )}
            </Space>
          </Card>
        )}
      </Modal>
    </Layout>
  )
}
