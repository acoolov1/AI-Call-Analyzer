/** Customer-account PBX pages now live under /console/accounts/[accountId]/... */
const MOVED_TENANT_MODULES = [
  'users', 'extensions', 'devices', 'numbers', 'inbound-routes', 'outbound-routes', 'class-of-service',
  'trunks', 'ivr', 'ring-groups', 'recordings', 'announcements', 'music-on-hold', 'wakeup-calls', 'billing',
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@wisecall/types'],
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000',
  },
  async rewrites() {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000'
    return [{ source: '/api/v1/:path*', destination: `${apiUrl}/api/v1/:path*` }]
  },
  async redirects() {
    const moved = (source, destination) => ({ source, destination, permanent: false })
    return [
      moved('/admin', '/console/accounts'),
      moved('/admin/accounts/:accountId', '/console/accounts/:accountId/settings'),
      moved('/admin/users', '/console/users'),
      moved('/admin/users/:userId', '/console/users/:userId'),
      moved('/admin/platform', '/console/admins'),
      moved('/admin/permissions', '/console/permissions'),
      moved('/settings/asterisk', '/console/servers'),
      moved('/settings/asterisk/servers', '/console/servers'),
      moved('/settings/system', '/console/system'),
      moved('/settings/email', '/console/email'),
      moved('/settings/yealink-provision', '/console/yealink'),
      moved('/settings/webphone', '/console/webphone'),
      moved('/settings/openai', '/console/openai'),
      moved('/settings/preferences', '/settings/account'),
      moved('/pbx-call-history', '/call-history'),
      ...MOVED_TENANT_MODULES.map((module) => moved(`/${module}`, '/console/accounts')),
    ]
  },
}

module.exports = nextConfig
