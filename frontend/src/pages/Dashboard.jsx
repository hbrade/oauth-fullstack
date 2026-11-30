import { useState } from 'react'
import { useAuth } from '../hook/useHook.js'
import { login } from '../lib/auth.js'

const API_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3001'

export default function Dashboard() {
  const { loading, user } = useAuth()
  const [apiResult, setApiResult] = useState(null)
  const [apiError, setApiError] = useState(null)

  if (loading) return <p>Laden...</p>

  const callBff = async (path) => {
    setApiResult(null)
    setApiError(null)
    try {
      const res = await fetch(`${API_URL}/bff/${path}`, {
        credentials: 'include',
      })
      if (res.status === 401) {
        login()
        return
      } // zuerst 401 prüfen
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(data)}`)
      setApiResult(data)
    } catch (e) {
      setApiError(e.message)
    }
  }

  const createTestItem = async () => {
    setApiResult(null)
    setApiError(null)
    try {
      const { csrfToken } = await fetch(`${API_URL}/bff/csrf`, {
        credentials: 'include',
      }).then((r) => r.json())
      const res = await fetch(`${API_URL}/bff/items`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({ name: '', quantity: -5, category: 'food' }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(data)}`)
      setApiResult(data)
    } catch (e) {
      setApiError(e.message)
    }
  }

  return (
    <div style={{ padding: '20px' }}>
      <h1>Dashboard</h1>
      <p>
        <strong>Name:</strong> {user?.name}
      </p>
      <p>
        <strong>Email:</strong> {user?.email}
      </p>

      <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
        <button onClick={() => callBff('messages')}>
          📨 Messages (read:messages)
        </button>
        <button onClick={createTestItem}>➕ Item anlegen (POST + CSRF)</button>
        <button onClick={() => callBff('admin')}>
          🛡️ Admin (admin:access)
        </button>
      </div>

      {apiResult && (
        <pre
          style={{ background: '#e8f5e9', padding: '10px', marginTop: '20px' }}
        >
          {JSON.stringify(apiResult, null, 2)}
        </pre>
      )}
      {apiError && (
        <pre
          style={{ background: '#ffebee', padding: '10px', marginTop: '20px' }}
        >
          {apiError}
        </pre>
      )}
    </div>
  )
}
