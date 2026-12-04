// Copyright (c) 2026 Workflow Controller Contributors
//
// Licensed under the MIT License (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://opensource.org/licenses/MIT
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'

const connectMock = vi.fn()
const checkAuthMock = vi.fn()

vi.mock('../composables/useSSE', () => ({
  useSSE: () => ({ connect: connectMock, disconnect: vi.fn(), config: { value: null } }),
}))
vi.mock('../composables/useAuth', () => ({
  useAuth: () => ({ checkAuth: checkAuthMock }),
}))
vi.mock('../components/common/NaiveBridge.vue', () => ({
  default: { template: '<slot />' },
}))

vi.mock('../components/layout/AppSidebar.vue', () => ({
  default: { template: '<aside />' },
}))
vi.mock('../components/SettingsModal.vue', () => ({
  default: { template: '<div />' },
}))
vi.mock('../composables/useAppearance', () => ({
  useAppearance: () => ({
    isDark: { value: false },
    selectedTheme: { value: { colors: {} } },
  }),
}))

async function mountApp() {
  const App = (await import('../App.vue')).default
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }] })
  await router.push('/')
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [router] } })
  await flushPromises()
  return wrapper
}

describe('App boot status', () => {
  it('shows a readable error and skips initialization when another instance runs', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      json: async () => ({ error: '该目录已有另一个 controller 实例运行' }),
    })))
    const wrapper = await mountApp()

    expect(wrapper.text()).toContain('该目录已有另一个 controller 实例运行')
    expect(wrapper.find('.boot-error').exists()).toBe(true)
    expect(connectMock).not.toHaveBeenCalled()
    expect(checkAuthMock).not.toHaveBeenCalled()
  })

  it('initializes normally when boot has no error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      json: async () => ({ error: null }),
    })))
    await mountApp()

    expect(connectMock).toHaveBeenCalled()
    expect(checkAuthMock).toHaveBeenCalled()
  })
})
