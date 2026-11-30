// A pending request_secret call. It never holds the secret itself.
export type SecretRequest = { id: string; label: string; reason: string; nerdFontIcons: boolean }

declare module 'claude-code' {
  interface PluginState {
    'secret-card': { request: SecretRequest | null }
  }
}
