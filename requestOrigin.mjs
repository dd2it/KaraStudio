import { join } from 'node:path'

// Same-origin guard shared by the endpoints that use server-side credentials or spend resources.
// Behind an HTTPS reverse proxy the page origin is https:// while Node sees http://: the scheme is
// read from X-Forwarded-Proto when the proxy is trusted (TRUST_PROXY), otherwise only the host must match.
export function isSameOrigin(request) {
  if (request.get('sec-fetch-site') === 'cross-site') return false
  const origin = request.get('origin')
  if (!origin) return true
  const host = request.get('host')
  if (origin === `${request.protocol}://${host}`) return true
  return request.protocol === 'http' && origin === `https://${host}`
}

// Python of the local virtual environment, on Windows as on Linux/macOS.
export const defaultPython = () => process.platform === 'win32' ? join('.venv-local', 'Scripts', 'python.exe') : join('.venv-local', 'bin', 'python')
