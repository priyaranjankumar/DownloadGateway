import axios, { isAxiosError } from 'axios'

export function errorDetail(error: unknown): string {
  if (isAxiosError(error)) {
    const detail = error.response?.data?.detail
    if (typeof detail === 'string') return detail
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
