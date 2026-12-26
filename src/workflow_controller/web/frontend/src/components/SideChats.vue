<!--
  Copyright (c) 2026 Workflow Controller Contributors

  Licensed under the MIT License (the "License");
  you may not use this file except in compliance with the License.
  You may obtain a copy of the License at

      http://opensource.org/licenses/MIT

  Unless required by applicable law or agreed to in writing, software
  distributed under the License is distributed on an "AS IS" BASIS,
  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
  See the License for the specific language governing permissions and
  limitations under the License.
-->
<script setup lang="ts">
import { h, ref, reactive, nextTick, onMounted, onUnmounted } from 'vue'
import { NButton } from 'naive-ui'
import { useToast } from '../composables/useToast'

const props = defineProps<{ source: string; run?: string | null; pending: boolean }>()
const active = defineModel<string>({ required: true })
const toast = useToast()
interface Entry { seq: number; type: string; text: string; turn_id: string }
interface Snapshot {
  btw_id: string; source_id: string; model: string
  active: string | null; cursor: number; events: Entry[]
  cutoff: { timestamp: string; preview: string }
}
interface Tab {
  data: Snapshot; number: number; draft: string; unread: boolean
  sending: boolean; closing: boolean; offline: boolean; polling: boolean
  retry?: { text: string; turn_id: string }
}
const tabs = ref<Tab[]>([])
const creating = ref(false)
const restoring = ref(true)
const key = 'btw.tabs.' + props.source
const inputs = new Map<string, HTMLTextAreaElement>()
const logs = new Map<string, HTMLElement>()
let disposed = false
let sequence = 0
let createId = ''
let timer: ReturnType<typeof setInterval>
let heartbeat: ReturnType<typeof setInterval>

// HTTP 局域网部署也可用的随机标识。
function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(20)), b => b.toString(16).padStart(2, '0')).join('')
}

// 只在当前浏览器页内保存所有者标识。
function owner() {
  const id = sessionStorage.getItem('btw.owner') || randomId()
  sessionStorage.setItem('btw.owner', id)
  return id
}

// 保留 HTTP 状态以区分过期与短时断线。
async function request(path: string, body?: object, method = body ? 'POST' : 'GET'): Promise<Response> {
  const res = await fetch('/api/v1/' + path, {
    method, headers: { 'Content-Type': 'application/json', 'X-Btw-Owner': owner() },
    body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))).detail
    throw Object.assign(new Error(typeof detail === 'string' ? detail : 'Side Chat 请求失败 ' + res.status), { status: res.status })
  }
  return res
}

// 只有依赖会话快照的操作才需要解析响应体，心跳和删除只检查状态。
async function requestSnapshot(path: string, body?: object): Promise<Snapshot> {
  const res = await request(path, body)
  if (res.status === 204) throw new Error('Side Chat 未返回会话数据')
  return res.json()
}

// 持久化标签顺序，不保存消息或输入。
function save(selected = active.value) {
  if (!disposed && !restoring.value) sessionStorage.setItem(key, JSON.stringify({
    ids: tabs.value.map(t => t.data.btw_id), selected,
  }))
}

// 隐藏的标签保留自己的输入及滚动位置。
function select(tab?: Tab) {
  const selected = tab?.data.btw_id ?? ''
  active.value = selected
  if (tab) {
    tab.unread = false
    void nextTick(() => inputs.get(active.value)?.focus())
  }
  save(selected)
}

// 用服务端 ID 合并创建重放响应。
function add(data: Snapshot) {
  const prior = tabs.value.find(t => t.data.btw_id === data.btw_id)
  if (prior) return prior
  const tab = reactive<Tab>({ data, number: ++sequence, draft: '', unread: false, sending: false, closing: false, offline: false, polling: false })
  tabs.value.push(tab)
  return tab
}

// 在来源页创建，不经过主会话输入框。
async function create() {
  if (creating.value || restoring.value || props.pending || tabs.value.length >= 3) return
  creating.value = true
  createId ||= randomId()
  try {
    const data = await requestSnapshot('sessions/' + encodeURIComponent(props.source) + '/btw', { request_id: createId, run_id: props.run })
    createId = ''
    if (disposed) await request('btw/' + data.btw_id, undefined, 'DELETE')
    else select(add(data))
  } catch (e: any) {
    if (e.status) createId = ''
    toast.error(e.status === 404 ? '来源不可用或内核尚未支持 Side Chat' : e.message)
  } finally { creating.value = false }
}

// 只合并新增事件，迟到的轮询不覆盖新轮次。
function update(tab: Tab, data: Snapshot) {
  if (disposed || data.cursor <= tab.data.cursor) return
  const log = logs.get(data.btw_id)
  const follow = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 60
  tab.data.events.push(...data.events.filter(e => e.seq > tab.data.cursor))
  tab.data.cursor = data.cursor
  tab.data.active = data.active
  if (!data.active && active.value !== data.btw_id) tab.unread = true
  if (follow && log) void nextTick(() => { log.scrollTop = log.scrollHeight })
}

// 删除当前标签时回到主会话。
function remove(tab: Tab) {
  tabs.value = tabs.value.filter(t => t !== tab)
  if (disposed) return
  if (active.value === tab.data.btw_id) select()
  else save()
}

// 后台生成也继续收取事件。
async function poll(tab: Tab) {
  if (disposed || tab.closing || tab.polling) return
  tab.polling = true
  try {
    const path = 'btw/' + tab.data.btw_id
    update(tab, await requestSnapshot(path + '?after=' + tab.data.cursor))
    tab.offline = false
  } catch (e: any) {
    if (disposed) return
    if ([404, 410].includes(e.status)) { remove(tab); toast.warning('侧会话已失效') }
    else tab.offline = true
  } finally { tab.polling = false }
}

// 续期不与轮询互斥，避免长时间生成时错过心跳。
async function renew(tab: Tab) {
  if (tab.closing) return
  try { await request('btw/' + tab.data.btw_id + '/heartbeat', {}) }
  catch { void poll(tab) }
}

// 仅解析成对的加粗标记，模型返回的 HTML 仍按文本展示。
function ReplyText({ text }: { text: string }) {
  return text.split(/\*\*([^*\n]+)\*\*/g).map((part, i) => i % 2 ? h('b', part) : part)
}

// 显示本地时间，兼容没有时间戳的旧转录。
function cutoffTime(value: string) {
  const time = new Date(value)
  return Number.isNaN(time.getTime()) ? '最近一次完整回复' : time.toLocaleString('zh-CN', { hour12: false })
}

// 网络失败时同一草稿复用轮次 ID。
async function send(tab: Tab) {
  if (tab.sending || tab.closing || tab.data.active || !tab.draft.trim()) return
  tab.sending = true
  const text = tab.draft
  if (tab.retry?.text !== text) tab.retry = { text, turn_id: randomId() }
  try {
    update(tab, await requestSnapshot('btw/' + tab.data.btw_id + '/turns', tab.retry))
    tab.retry = undefined
    tab.draft = ''
  } catch (e: any) {
    // 明确拒绝后换新 ID，结果未知时沿用原 ID 防止重复提交。
    if (e.status >= 400 && e.status < 500) tab.retry = undefined
    toast.error(e.message)
    void poll(tab)
  } finally { tab.sending = false }
}

// 取消只作用于点击时的轮次。
async function cancel(tab: Tab) {
  try { update(tab, await requestSnapshot('btw/' + tab.data.btw_id + '/turns/' + tab.data.active + '/cancel', {})) }
  catch (e: any) { toast.error(e.message) }
}

// 关闭前确认未完成的工作。
async function close(tab: Tab) {
  if (tab.closing || ((tab.sending || tab.data.active || tab.draft) && !window.confirm('结束侧会话并丢弃未完成的内容？'))) return
  tab.closing = true
  try {
    await request('btw/' + tab.data.btw_id, undefined, 'DELETE')
    remove(tab)
  } catch (e: any) { toast.error(e.message) }
  finally { tab.closing = false }
}

onMounted(async () => {
  active.value = ''
  timer = setInterval(() => tabs.value.forEach(t => { if (t.data.active || t.offline) void poll(t) }), 1200)
  heartbeat = setInterval(() => tabs.value.forEach(t => void renew(t)), 30000)
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || '{}')
    for (const id of saved.ids ?? []) {
      try {
        const data = await requestSnapshot('btw/' + encodeURIComponent(id))
        if (disposed) return
        if (data.source_id === props.source) add(data)
      } catch (e: any) {
        if (disposed) return
        if (e.status !== 404 && e.status !== 410) {
          toast.warning('恢复失败，请刷新重试')
          continue
        }
        // 仅移除明确失效的标签，保留暂时无法恢复的标签及其顺序。
        saved.ids = saved.ids.filter((other: string) => other !== id)
        if (saved.selected === id) saved.selected = ''
        if (saved.ids.length) sessionStorage.setItem(key, JSON.stringify(saved))
        else sessionStorage.removeItem(key)
        toast.warning('侧会话已失效')
      }
    }
    if (!disposed) select(tabs.value.find(t => t.data.btw_id === saved.selected))
  } catch {
    sessionStorage.removeItem(key)
  } finally { restoring.value = false }
})
onUnmounted(() => { disposed = true; clearInterval(timer); clearInterval(heartbeat) })
</script>

<template>
  <nav class="chats" aria-label="会话切换">
    <button v-if="tabs.length" :aria-pressed="!active" @click="select()">主会话</button>
    <span v-for="tab in tabs" :key="tab.data.btw_id">
      <button :aria-pressed="active === tab.data.btw_id" @click="select(tab)">侧会话 {{ tab.number }}{{ tab.unread ? ' •' : '' }}</button>
      <button aria-label="关闭侧会话" @click="close(tab)">×</button>
    </span>
    <n-button size="small" ghost :loading="creating" :disabled="pending || restoring || tabs.length >= 3" @click="create">＋ Side Chat</n-button>
  </nav>
  <section v-for="tab in tabs" v-show="active === tab.data.btw_id" :key="tab.data.btw_id" class="side">
    <header>
      <div class="meta">
        <strong>{{ tab.data.model }}</strong>
        <span>继承至 {{ cutoffTime(tab.data.cutoff.timestamp) }}</span>
        <span>项目只读 · 单独计费</span>
      </div>
      <div class="preview" :title="tab.data.cutoff.preview">主会话 · <ReplyText :text="tab.data.cutoff.preview || ''" /></div>
    </header>
    <div :ref="el => el ? logs.set(tab.data.btw_id, el as HTMLElement) : logs.delete(tab.data.btw_id)" class="messages" role="log" aria-label="侧会话消息">
      <p v-if="!tab.data.events.length">已继承主会话上下文。在这里提问不会中断主任务。</p>
      <article v-for="event in tab.data.events" :key="event.seq" :class="event.type">
        <strong v-if="event.type === 'completed'">Side Chat</strong>
        <div v-if="event.type === 'completed'"><ReplyText :text="event.text" /></div>
        <div v-else>{{ event.text }}</div>
        <button v-if="event.type === 'failed'" @click="tab.draft = tab.data.events.find(e => e.turn_id === event.turn_id && e.type === 'user')?.text ?? ''">重新填入问题</button>
      </article>
      <p v-if="tab.offline">连接中断，正在重试…</p><p v-else-if="tab.data.active">正在回答…</p>
    </div>
    <footer>
      <textarea :ref="el => el ? inputs.set(tab.data.btw_id, el as HTMLTextAreaElement) : inputs.delete(tab.data.btw_id)" v-model="tab.draft" :disabled="tab.sending" aria-label="侧会话问题" maxlength="16000" placeholder="询问侧会话，Shift + Enter 换行" @keydown.enter.exact="e => { if (!e.isComposing) { e.preventDefault(); send(tab) } }" />
      <n-button v-if="tab.data.active" @click="cancel(tab)">取消</n-button>
      <n-button v-else type="primary" :loading="tab.sending" :disabled="!tab.draft.trim()" @click="send(tab)">发送</n-button>
    </footer>
  </section>
</template>

<style scoped>
.chats, .chats span, .meta, footer { display:flex; align-items:center; gap:8px }
.chats { flex:none; overflow-x:auto; margin-bottom:12px }
.chats span { gap:0; white-space:nowrap }
button:not(.n-button) { border:0; background:transparent; color:var(--workflow-controller-text-muted); cursor:pointer; padding:7px 12px; white-space:nowrap; border-radius:7px }
button:not(.n-button):hover, button[aria-pressed=true]:not(.n-button) { background:color-mix(in srgb, var(--workflow-controller-primary) 14%, transparent); color:var(--workflow-controller-primary) }
.side { flex:1; min-height:0; display:flex; flex-direction:column; background:var(--workflow-controller-card); border:1px solid var(--workflow-controller-border); border-radius:14px; overflow:hidden }
header { padding:16px 20px; border-bottom:1px solid var(--workflow-controller-border) }
header, p { font-size:13px; color:var(--workflow-controller-text-muted) }
.meta { flex-wrap:wrap; gap:6px 16px }
.meta strong { color:var(--workflow-controller-text) }
.meta span:last-child { margin-left:auto; color:var(--workflow-controller-primary) }
.preview { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; margin-top:6px }
.messages { overflow:auto; flex:1; min-height:0; padding:4px 24px }
.messages, footer { box-sizing:border-box; width:100%; max-width:900px; margin-inline:auto }
article { overflow-wrap:anywhere; margin:20px 0; line-height:1.8; color:var(--workflow-controller-text); font-size:15px }
article div { white-space:pre-wrap }
article strong { display:block; color:var(--workflow-controller-primary); font-size:13px; margin-bottom:5px }
.user { background:color-mix(in srgb, var(--workflow-controller-primary) 17%, transparent); border-radius:14px 14px 3px 14px; padding:10px 16px; width:fit-content; max-width:85%; margin-left:auto }
.failed { color:#fca5a5 }
footer { padding:16px 20px 20px; gap:12px }
textarea { flex:1; min-width:0; resize:vertical; min-height:46px; max-height:30vh; box-sizing:border-box; background:var(--workflow-controller-input); border:1px solid var(--workflow-controller-border); border-radius:9px; padding:10px 14px; color:inherit; font:inherit }
textarea:focus { outline:1px solid var(--workflow-controller-primary) }
</style>
