'use client'

import { useMemo, useState } from 'react'
import { redirect } from 'next/navigation'
import { useSession } from 'next-auth/react'
import DashboardLayout from '@/components/DashboardLayout'
import { useEmailIntegration, useDisconnectEmail, useTestEmail } from '@/hooks/use-email-integration'
import { useSearchParam } from '@/hooks/use-search-param'
import { useUser } from '@/hooks/use-user'
import { useMyPermissions, hasPermission } from '@/hooks/use-permissions'
import { isAdmin } from '@/lib/permissions'
import { apiErrorMessage } from '@/lib/api-errors'

const GOOGLE_START_PATH = '/api/integrations/google/start'

function getErrorMessage(rawError: string) {
  const value = String(rawError || '').trim()
  if (!value) return 'Unable to complete Google Workspace connection.'

  if (value === 'missing_google_oauth_config') {
    return 'Google OAuth environment variables are not fully configured yet.'
  }

  if (value === 'invalid_google_oauth_state') {
    return 'The Google OAuth session expired or could not be verified. Please try again.'
  }

  if (value === 'access_denied') {
    return 'Google access was denied before the connection completed.'
  }

  if (value === 'google_callback_failed') {
    return 'Google callback processing failed. Please try again.'
  }

  return decodeURIComponent(value.replace(/\+/g, ' '))
}

export default function EmailIntegrationSettingsPage() {
  const { data: session, status } = useSession()
  const { data: currentUser, isLoading: isLoadingUser } = useUser()
  const { data: myPermissions, isLoading: isLoadingPerms } = useMyPermissions({ enabled: !!currentUser })

  const canView =
    isAdmin(currentUser)
    || hasPermission(myPermissions, 'email_integration.view')
    || hasPermission(myPermissions, 'email_integration.edit')
  const canEdit =
    isAdmin(currentUser)
    || hasPermission(myPermissions, 'email_integration.edit')

  const {
    data: integration,
    isLoading: isLoadingIntegration,
    error: integrationError,
  } = useEmailIntegration({ enabled: !!currentUser && canView })
  const disconnectMutation = useDisconnectEmail()
  const testEmailMutation = useTestEmail()

  const [testEmailInput, setTestEmail] = useState<string | null>(null)
  const testEmail = testEmailInput ?? session?.user?.email ?? ''
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState<'success' | 'error' | 'info'>('info')

  // Result of the Google OAuth round trip, shown until an action on this page sets its own message.
  const oauthConnected = useSearchParam('connected') === '1'
  const oauthError = useSearchParam('error')
  const shownMessage =
    message ||
    (oauthConnected ? 'Google Workspace mailbox connected successfully.' : oauthError ? getErrorMessage(oauthError) : '')
  const shownMessageType = message ? messageType : oauthConnected ? 'success' : 'error'

  const formattedScopes = useMemo(() => integration?.scopes?.join(' ') || '', [integration?.scopes])

  if (status === 'loading' || isLoadingUser || isLoadingPerms) {
    return <DashboardLayout><div /></DashboardLayout>
  }

  if (status === 'unauthenticated') {
    redirect('/login')
  }

  if (!canView) {
    return (
      <DashboardLayout>
        <div className="settings-container">
          <div className="page-header">
            <h1 className="page-title">Email Integration</h1>
            <p className="page-subtitle">You do not have permission to view email integration settings.</p>
          </div>
        </div>
        <style jsx>{styles}</style>
      </DashboardLayout>
    )
  }

  const handleDisconnect = async () => {
    if (!canEdit) return
    const confirmed = window.confirm('Disconnect the current Google Workspace mailbox from WiseCall?')
    if (!confirmed) return

    setMessage('')
    try {
      await disconnectMutation.mutateAsync()
      setMessage('Google Workspace mailbox disconnected.')
      setMessageType('success')
    } catch (error) {
      setMessage(apiErrorMessage(error, 'Failed to disconnect the Google Workspace mailbox.'))
      setMessageType('error')
    }
  }

  const handleSendTest = async () => {
    setMessage('')
    try {
      await testEmailMutation.mutateAsync({ to: testEmail })
      setMessage('Test email sent successfully.')
      setMessageType('success')
    } catch (error) {
      setMessage(apiErrorMessage(error, 'Failed to send the test email.'))
      setMessageType('error')
    }
  }

  return (
    <DashboardLayout>
      <div className="settings-container">
        <div className="page-header">
          <h1 className="page-title">Email Integration</h1>
          <p className="page-subtitle">
            Connect Google Workspace (Gmail) to send notifications from your shared inbox.
          </p>
        </div>

        <div className="settings-sections">
          {shownMessage && <div className={`settings-message ${shownMessageType}`}>{shownMessage}</div>}

          {integrationError && (
            <div className="settings-message error">
              Failed to load email integration status. Please refresh and try again.
            </div>
          )}

          <div className="settings-section">
            <div className="section-header">
              <div>
                <h2 className="section-title">Connected Account</h2>
                <p className="section-subtitle">Google Workspace mailbox used for outbound platform email.</p>
              </div>
            </div>

            <div className="settings-card">
              {isLoadingIntegration ? (
                <div className="setting-value">Loading integration status...</div>
              ) : integration?.connected ? (
                <>
                  <div className="setting-item">
                    <div className="setting-label">Connected Account</div>
                    <div className="setting-value">{integration.connectedEmail || 'Connected'}</div>
                  </div>

                  <div className="setting-item">
                    <div className="setting-label">Scopes</div>
                    <div className="setting-value scope-value">
                      {formattedScopes || 'No scopes returned by Google'}
                    </div>
                  </div>

                  <div className="button-row">
                    <a className={`primary-btn ${!canEdit ? 'disabled-link' : ''}`} href={canEdit ? GOOGLE_START_PATH : undefined}>
                      Reconnect
                    </a>
                    <button
                      type="button"
                      className="ghost-btn danger-btn"
                      disabled={!canEdit || disconnectMutation.isPending}
                      onClick={handleDisconnect}
                    >
                      {disconnectMutation.isPending ? 'Disconnecting...' : 'Disconnect'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="setting-item">
                    <div className="setting-label">Status</div>
                    <div className="setting-value">Not connected</div>
                    <div className="setting-hint">
                      Connect a Google Workspace mailbox to enable outbound platform email. The account is chosen during the Google sign-in flow.
                    </div>
                  </div>

                  <div className="button-row">
                    <a
                      className={`primary-btn ${(!canEdit || !integration?.configured) ? 'disabled-link' : ''}`}
                      href={canEdit && integration?.configured ? GOOGLE_START_PATH : undefined}
                    >
                      Connect Google Workspace
                    </a>
                  </div>
                </>
              )}
            </div>
          </div>

          {integration && !integration.configured && (
            <div className="settings-section">
              <div className="section-header">
                <div>
                  <h2 className="section-title">Configuration Required</h2>
                  <p className="section-subtitle">The server is missing the Google OAuth settings needed to connect Gmail.</p>
                </div>
              </div>

              <div className="settings-card">
                <div className="setting-item">
                  <div className="setting-label">Missing Environment Variables</div>
                  <div className="chip-row">
                    {(integration?.missingEnvVars || []).map((envVar) => (
                      <span key={envVar} className="scope-chip">{envVar}</span>
                    ))}
                  </div>
                  {integration?.redirectUri && (
                    <div className="setting-hint">Authorized redirect URI: {integration.redirectUri}</div>
                  )}
                </div>
              </div>
            </div>
          )}

          {integration?.connected && integration.missingScopes.length > 0 && (
            <div className="settings-section">
              <div className="section-header">
                <div>
                  <h2 className="section-title">Additional Access Needed</h2>
                  <p className="section-subtitle">Reconnect the mailbox to grant the full Gmail scopes WiseCall expects.</p>
                </div>
              </div>

              <div className="settings-card">
                <div className="setting-item">
                  <div className="setting-label">Missing Scopes</div>
                  <div className="chip-row">
                    {integration.missingScopes.map((scope) => (
                      <span key={scope} className="scope-chip">{scope}</span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="settings-section">
            <div className="section-header">
              <div>
                <h2 className="section-title">Test</h2>
                <p className="section-subtitle">Send a test email to confirm delivery.</p>
              </div>
              <button
                type="button"
                className="primary-btn"
                disabled={!canEdit || !integration?.connected || testEmailMutation.isPending || !testEmail.trim()}
                onClick={handleSendTest}
              >
                {testEmailMutation.isPending ? 'Sending...' : 'Send'}
              </button>
            </div>

            <div className="settings-card">
              <div className="field-label">To</div>
              <input
                className="text-input"
                value={testEmail}
                onChange={(event) => setTestEmail(event.target.value)}
                placeholder="name@example.com"
              />
            </div>
          </div>
        </div>
      </div>

      <style jsx>{styles}</style>
    </DashboardLayout>
  )
}

const styles = `
  .settings-container {
    width: 100%;
    padding: 18px 32px 32px;
  }

  .page-header {
    margin-bottom: 32px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-height: 64px;
    padding-top: 0;
  }

  .page-title {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
    color: #2f2f2f;
    letter-spacing: -0.2px;
    margin-bottom: 4px;
  }

  .page-subtitle {
    margin: 0;
    font-size: 13px;
    color: #787774;
  }

  .settings-sections {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .settings-section {
    background: #fff;
    border: 1px solid #e9e9e7;
    border-radius: 14px;
    overflow: hidden;
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 18px 20px;
    border-bottom: 1px solid #f1f1ef;
  }

  .section-title {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: #37352f;
  }

  .section-subtitle {
    margin: 4px 0 0;
    font-size: 12px;
    color: #787774;
  }

  .settings-card {
    padding: 20px;
  }

  .setting-item {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .setting-item + .setting-item {
    margin-top: 18px;
  }

  .setting-label,
  .field-label {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #787774;
  }

  .setting-value {
    font-size: 14px;
    color: #2f2f2f;
    line-height: 1.5;
  }

  .setting-hint {
    font-size: 12px;
    color: #787774;
    line-height: 1.5;
  }

  .scope-value {
    word-break: break-word;
  }

  .text-input {
    width: 100%;
    margin-top: 8px;
    border: 1px solid #dfdfdc;
    border-radius: 10px;
    padding: 10px 12px;
    font-size: 14px;
    color: #2f2f2f;
    background: #fff;
    outline: none;
    transition: border-color 0.18s ease, box-shadow 0.18s ease;
  }

  .text-input:focus {
    border-color: var(--app-accent);
    box-shadow: 0 0 0 3px var(--app-accent-ring);
  }

  .button-row {
    display: flex;
    gap: 10px;
    margin-top: 18px;
    flex-wrap: wrap;
  }

  .primary-btn,
  .ghost-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    border-radius: 10px;
    padding: 10px 14px;
    font-size: 13px;
    font-weight: 600;
    transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease;
    cursor: pointer;
    text-decoration: none;
  }

  .primary-btn {
    border: 1px solid var(--app-accent);
    background: var(--app-accent);
    color: #fff;
  }

  .primary-btn:hover {
    background: var(--app-accent-hover);
    border-color: var(--app-accent-hover);
  }

  .ghost-btn {
    border: 1px solid #dfdfdc;
    background: #fff;
    color: #37352f;
  }

  .ghost-btn:hover {
    background: #f7f6f3;
  }

  .danger-btn {
    color: #b42318;
  }

  .primary-btn:disabled,
  .ghost-btn:disabled,
  .disabled-link {
    opacity: 0.55;
    pointer-events: none;
  }

  .settings-message {
    border-radius: 12px;
    padding: 12px 14px;
    font-size: 13px;
    line-height: 1.5;
    border: 1px solid transparent;
  }

  .settings-message.success {
    background: #ecfdf3;
    border-color: #abefc6;
    color: #067647;
  }

  .settings-message.error {
    background: #fef3f2;
    border-color: #fecdca;
    color: #b42318;
  }

  .settings-message.info {
    background: var(--app-accent-soft-bg);
    border-color: var(--app-accent-soft-border);
    color: #2f2f2f;
  }

  .chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }

  .scope-chip {
    display: inline-flex;
    align-items: center;
    border-radius: 999px;
    background: #f7f6f3;
    border: 1px solid #e9e9e7;
    padding: 6px 10px;
    font-size: 12px;
    color: #37352f;
    word-break: break-word;
  }

  @media (max-width: 720px) {
    .settings-container {
      padding: 18px 16px 24px;
    }

    .section-header {
      flex-direction: column;
      align-items: flex-start;
    }
  }
`
