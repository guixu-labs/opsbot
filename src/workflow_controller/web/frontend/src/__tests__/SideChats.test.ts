/*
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
*/
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { ref, defineComponent } from 'vue'
import SideChats from '../components/SideChats.vue'

it('creates by REST and switches without losing the draft or recreating the chat', async () => {
  sessionStorage.clear()
  const data = { btw_id: 'b', source_id: 's', model: 'model', active: null, cutoff: { timestamp: 'today' }, events: [], cursor: 0 }
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(data, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ ...data, active: 't', cursor: 1, events: [{ seq: 1, type: 'user', text: 'hello', turn_id: 't' }] }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetch)
  const app = mount(defineComponent({
    components: { SideChats },
    setup: () => ({ active: ref('') }),
    template: '<SideChats v-model="active" source="s" :pending="false" /><main v-show="!active">Main</main>',
  }), { attachTo: document.body })
  try {
    await flushPromises()
    await app.get('nav button').trigger('click')
    await flushPromises()
    expect(fetch.mock.calls[0]![0]).toBe('/api/v1/sessions/s/btw')
    expect(Object.keys(JSON.parse(fetch.mock.calls[0]![1].body))).toEqual(['request_id'])
    expect(app.get('main').isVisible()).toBe(false)
    await app.get('textarea').setValue('hello')
    await app.get('nav button').trigger('click')
    expect(app.get('section').isVisible()).toBe(false)
    expect(app.get('main').isVisible()).toBe(true)
    await app.get('nav span button').trigger('click')
    expect(JSON.parse(sessionStorage.getItem('btw.tabs.s')!).selected).toBe('b')
    expect(app.get('textarea').element.value).toBe('hello')
    await app.get('footer button').trigger('click')
    await flushPromises()
    expect(fetch.mock.calls[1]![0]).toBe('/api/v1/btw/b/turns')
    expect(app.get('article').text()).toBe('hello')
    vi.stubGlobal('confirm', () => true)
    await app.get('[aria-label="关闭侧会话"]').trigger('click')
    await flushPromises()
    expect(fetch.mock.calls[2]![1].method).toBe('DELETE')
    expect(app.get('main').isVisible()).toBe(true)
  } finally {
    app.unmount()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it.each([
  { failure: '409', reuse: false },
  { failure: 'network', reuse: true },
  { failure: '204', reuse: true },
])('preserves the draft and chooses the retry ID after $failure', async ({ failure, reuse }) => {
  sessionStorage.clear()
  const chat = { btw_id: 'b', source_id: 's', active: null, cutoff: { timestamp: 'today' }, events: [], cursor: 0 }
  const ids: string[] = []
  const error = vi.fn()
  vi.stubGlobal('$message', { error })
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!url.endsWith('/turns')) return Response.json(chat)
    ids.push(JSON.parse(String(init.body)).turn_id)
    if (ids.length === 1) {
      if (failure === 'network') throw new TypeError('offline')
      return new Response(null, { status: Number(failure) })
    }
    return Response.json({ ...chat, cursor: 1, active: ids[1] })
  })
  const app = mount(SideChats, { props: { modelValue: '', source: 's', pending: false } })
  try {
    await flushPromises()
    await app.get('nav button').trigger('click')
    await flushPromises()
    const input = app.get('textarea')
    await input.setValue('same question')
    await app.get('footer button').trigger('click')
    await flushPromises()
    expect(input.element.value).toBe('same question')
    if (failure === '204') expect(error).toHaveBeenCalledWith('Side Chat 未返回会话数据')
    await app.get('footer button').trigger('click')
    await flushPromises()
    expect(ids).toHaveLength(2)
    expect(ids[0] === ids[1]).toBe(reuse)
    expect(input.element.value).toBe('')
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
  }
})

it('forgets expired tabs on restore but retries temporary failures on the next visit', async () => {
  sessionStorage.clear()
  const key = 'btw.tabs.s'
  sessionStorage.setItem(key, JSON.stringify({ ids: ['gone', 'retry', 'missing', 'live'], selected: 'gone' }))
  const fetch = vi.fn(async (url: string) => {
    const id = url.split('/').pop()
    if (id === 'live') return Response.json({ btw_id: id, source_id: 's', cutoff: {}, events: [] })
    return new Response(null, { status: id === 'retry' ? 503 : id === 'missing' ? 404 : 410 })
  })
  vi.stubGlobal('fetch', fetch)
  const props = { modelValue: '', source: 's', pending: false }
  let app = mount(SideChats, { props })
  try {
    await flushPromises()
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual({ ids: ['retry', 'live'], selected: '' })
    app.unmount()
    fetch.mockClear()
    app = mount(SideChats, { props })
    await flushPromises()
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/v1/btw/retry', '/api/v1/btw/live'])
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
    sessionStorage.clear()
  }
})
