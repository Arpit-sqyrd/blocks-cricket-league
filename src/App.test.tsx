import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from './App.tsx'

describe('scaffold', () => {
  it('renders the app title', () => {
    expect(renderToString(<App />)).toContain('Office Cricket League')
  })
})
