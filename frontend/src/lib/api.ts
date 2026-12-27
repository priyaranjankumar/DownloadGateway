import axios, { isAxiosError } from 'axios'

export function errorDetail(error: unknown): string {
  if (isAxiosError(error)) {
    const status = error.response?.status
    const detail = error.response?.data?.detail
    if (status === 429) {
      const retryAfter = error.response?.headers?.['retry-after']
      if (retryAfter) {
        return typeof detail === 'string'
          ? `${detail} (retry in ${retryAfter}s)`
          : `Too many requests. Retry in ${retryAfter}s.`
      }
    }
    if (typeof detail === 'string' && detail.trim()) return detail
    if (Array.isArray(detail) && detail.length > 0) {
      const messages = detail
        .map((item) => {
          if (typeof item === 'string') return item
          if (item && typeof item === 'object' && 'msg' in item && typeof item.msg === 'string') {
            const loc = Array.isArray((item as { loc?: unknown[] }).loc)
              ? (item as { loc: unknown[] }).loc.filter((p) => p !== 'body').join('.')
              : ''
            return loc ? `${loc}: ${item.msg}` : item.msg
          }
          return null
        })
        .filter((m): m is string => Boolean(m))
      if (messages.length > 0) return messages.join('; ')
    }
  }
  return error instanceof Error ? error.message : 'Request failed'
}

const api = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json',
  },
})

// Inject JWT token into every outgoing request
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token')
    if (token) {
      config.headers = config.headers || {}
      if (typeof config.headers.set === 'function') {
        config.headers.set('Authorization', `Bearer ${token}`)
      } else {
        config.headers['Authorization'] = `Bearer ${token}`
      }
    }
    return config
  },
)

// Response interceptor: do NOT auto-redirect or clear tokens here.
// Auth state is managed by AppLayout and LoginPage, not by a global interceptor.
// This eliminates the race condition where stale 401s wipe a freshly stored token.

export default api
