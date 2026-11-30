import { useAuth } from '../hook/useHook.js'
import { login, logout } from '../lib/auth.js'

export function AuthButton() {
  const { loading, user } = useAuth()

  if (loading) return null // während /auth/me lädt, nichts zeigen

  return (
    <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
      {!user ? (
        <button
          onClick={login}
          style={{
            padding: '8px 16px',
            backgroundColor: '#0066cc',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            cursor: 'pointer',
          }}
        >
          🔐 Login
        </button>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {user.picture && (
              <img
                src={user.picture}
                alt={user.name}
                style={{ width: '32px', height: '32px', borderRadius: '50%' }}
              />
            )}
            <span>{user.name || user.email}</span>
          </div>
          <button
            onClick={logout}
            style={{
              padding: '8px 16px',
              backgroundColor: '#cc0000',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
            }}
          >
            Logout
          </button>
        </>
      )}
    </div>
  )
}
