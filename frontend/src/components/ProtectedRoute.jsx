import { useAuth } from '../hook/useHook.js'
import { login } from '../lib/auth.js'

export function ProtectedRoute({ children }) {
  const { loading, user } = useAuth()

  if (loading) {
    return (
      <div style={{ padding: '20px', textAlign: 'center' }}>Loading...</div>
    )
  }

  if (!user) {
    login()
    return null
  }
  return children
}
