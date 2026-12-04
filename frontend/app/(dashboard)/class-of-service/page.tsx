'use client'

import DashboardLayout from '@/components/DashboardLayout'
import { useResolvedPbxPlatform } from '@/hooks/use-pbx-platform'
import AsteriskClassOfServiceView from './AsteriskClassOfServiceView'

/**
 * Class of Service page — native Asterisk only (there is no FreePBX equivalent; CoS is our
 * VitalPBX-style per-extension outbound-permission layer). The nav item is gated to the
 * Asterisk platform, but we also branch here so a FreePBX account that lands on the URL just
 * sees an empty shell rather than Asterisk requests firing.
 */
export default function ClassOfServicePage() {
  const { data: platform, isLoading } = useResolvedPbxPlatform()
  if (isLoading && !platform) {
    return <DashboardLayout><div /></DashboardLayout>
  }
  if (platform !== 'asterisk') {
    return <DashboardLayout><div /></DashboardLayout>
  }
  return <AsteriskClassOfServiceView />
}
