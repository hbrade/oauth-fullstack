import { useState, useEffect } from 'react'

export function useAuth() {
  const [state, setState] = useState({ loading: true, user: null })
  useEffect(() => {
    fetch('http://localhost:3001/auth/me', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => setState({ loading: false, user: data?.user ?? null }))
      .catch(() => setState({ loading: false, user: null }))
  }, [])
  return state
}
