import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Crosshair, ExternalLink, MapPin, Plus, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/query'
import { friendlyError } from '@/lib/errors'
import { getPosition, mapLink } from '@/lib/geo'
import { useEmployeesLite } from '@/lib/lookups'
import { useAuth } from '@/features/auth/AuthProvider'
import { DataTable } from '@/components/DataTable'
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, Select } from '@/components/ui'
import { useOfficeLocations } from './TodayAttendanceCard'

const blank = { name: '', lat: '', lng: '', radius: '100' }

/** Settings → Office locations: where staff may check in/out, and who may check in from anywhere. */
export function OfficeLocations() {
  const { org, can } = useAuth()
  const qc = useQueryClient()
  const editable = can('attendance.manage_policy')
  const q = useOfficeLocations()
  const [f, setF] = useState(blank)
  const [locating, setLocating] = useState(false)
  const refresh = () => qc.invalidateQueries({ queryKey: ['office_locations'] })

  const here = async () => {
    setLocating(true)
    try {
      const p = await getPosition()
      setF((v) => ({ ...v, lat: p.lat.toFixed(6), lng: p.lng.toFixed(6) }))
      toast.success(`Location captured (accurate to about ${Math.round(p.accuracy)} m)`)
    } catch (e) { toast.error((e as Error).message) } finally { setLocating(false) }
  }
  const lat = Number(f.lat), lng = Number(f.lng), radius = Number(f.radius)
  const valid = f.name.trim().length >= 2 && f.lat !== '' && f.lng !== '' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && radius >= 20 && radius <= 5000
  const add = useMutation({ mutationFn: async () => unwrap(await supabase.from('office_locations').insert({ org_id: org!.id, name: f.name.trim(), latitude: lat, longitude: lng, radius_m: radius })),
    onSuccess: () => { toast.success('Office location added. Check-in and check-out now need to be done at the office.'); setF(blank); refresh() } })
  const update = useMutation({ mutationFn: async ({ id, patch }: { id: string; patch: Record<string, unknown> }) => unwrap(await supabase.from('office_locations').update(patch).eq('id', id)),
    onSuccess: () => { toast.success('Saved'); refresh() } })
  const del = useMutation({ mutationFn: async (id: string) => unwrap(await supabase.from('office_locations').delete().eq('id', id)), onSuccess: refresh })

  const active = (q.data ?? []).filter((o) => o.is_active).length
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Office locations" description={active
          ? 'Check-in and check-out are accepted only within the radius of an active office. The database checks the distance, so it cannot be bypassed from the app.'
          : 'No active office location: staff can check in from anywhere. Add your office to require check-in at the office.'} />
        {editable && <CardBody className="grid gap-3 border-b sm:grid-cols-[2fr_1fr_1fr_1fr] sm:items-end">
          <Field label="Office name">{(p) => <Input {...p} placeholder="e.g. Jaipur campus" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Latitude">{(p) => <Input {...p} inputMode="decimal" placeholder="26.870600" value={f.lat} onChange={(e) => setF({ ...f, lat: e.target.value.trim() })} />}</Field>
          <Field label="Longitude">{(p) => <Input {...p} inputMode="decimal" placeholder="75.775200" value={f.lng} onChange={(e) => setF({ ...f, lng: e.target.value.trim() })} />}</Field>
          <Field label="Radius (m)" hint="20 – 5000">{(p) => <Input {...p} type="number" min={20} max={5000} value={f.radius} onChange={(e) => setF({ ...f, radius: e.target.value })} />}</Field>
          <div className="flex flex-wrap gap-2 sm:col-span-4">
            <Button variant="outline" loading={locating} onClick={here}><Crosshair />Use my current location</Button>
            {f.lat && f.lng && <a className="inline-flex items-center gap-1 self-center text-sm text-primary underline" href={mapLink(lat, lng)} target="_blank" rel="noreferrer">Check on Google Maps<ExternalLink className="size-3.5" /></a>}
            <Button disabled={!valid} loading={add.isPending} onClick={() => add.mutate()}><Plus />Add office</Button>
          </div>
          <p className="text-xs text-muted-foreground sm:col-span-4">Tip: stand inside the office with your phone's GPS on and tap "Use my current location". Or in Google Maps, long-press the office and copy the two numbers shown.</p>
        </CardBody>}
        <DataTable rows={q.data} loading={q.isLoading} error={q.error ? friendlyError(q.error) : null} onRetry={q.refetch}
          empty={<EmptyState icon={<MapPin />} title="No office locations" description="Staff can check in from anywhere until you add one." />} columns={[
            { key: 'n', header: 'Office', render: (o) => <span className="font-medium">{o.name}</span> },
            { key: 'p', header: 'Position', render: (o) => <a className="inline-flex items-center gap-1 text-sm text-primary underline" href={mapLink(o.latitude, o.longitude)} target="_blank" rel="noreferrer">
              {o.latitude.toFixed(5)}, {o.longitude.toFixed(5)}<ExternalLink className="size-3.5" /></a> },
            { key: 'r', header: 'Radius', render: (o) => editable
              ? <Input type="number" aria-label={`Radius for ${o.name}`} className="w-24" min={20} max={5000} defaultValue={o.radius_m}
                  onBlur={(e) => { const v = Number(e.target.value); if (v !== o.radius_m && v >= 20 && v <= 5000) update.mutate({ id: o.id, patch: { radius_m: v } }) }} />
              : `${o.radius_m} m` },
            { key: 's', header: 'Status', render: (o) => editable
              ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={o.is_active} onChange={(e) => update.mutate({ id: o.id, patch: { is_active: e.target.checked } })} />Active</label>
              : o.is_active ? <Badge tone="green">Active</Badge> : <Badge tone="slate">Off</Badge> },
            { key: 'x', header: '', render: (o) => editable && <Button size="icon" variant="ghost" aria-label={`Delete ${o.name}`}
              onClick={() => { if (confirm(`Delete ${o.name}?`)) del.mutate(o.id) }}><Trash2 /></Button> },
          ]} />
      </Card>
      <AnywhereEmployees editable={editable} />
    </div>
  )
}

function AnywhereEmployees({ editable }: { editable: boolean }) {
  const qc = useQueryClient()
  const emps = useEmployeesLite()
  const q = useQuery({ queryKey: ['office_locations', 'anywhere'],
    queryFn: async () => unwrap(await supabase.from('employee_profiles').select('id, full_name, designation').eq('attendance_anywhere', true).order('full_name')) as
      { id: string; full_name: string; designation: string | null }[] })
  const [pick, setPick] = useState('')
  const set = useMutation({ mutationFn: async ({ id, allowed }: { id: string; allowed: boolean }) => unwrap(await supabase.rpc('set_attendance_anywhere', { p_employee: id, p_allowed: allowed })),
    onSuccess: (_d, v) => { toast.success(v.allowed ? 'Can now check in from anywhere' : 'Must now check in at the office'); setPick(''); qc.invalidateQueries({ queryKey: ['office_locations'] }) } })
  const already = new Set((q.data ?? []).map((e) => e.id))
  return (
    <Card>
      <CardHeader title="Can check in from anywhere" description="Field staff or people working from home. Their location is still recorded when their device shares it." />
      {editable && <CardBody className="flex flex-col gap-2 border-b sm:flex-row">
        <Select aria-label="Employee" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Choose an employee…</option>
          {(emps.data ?? []).filter((e) => !already.has(e.id)).map((e) => <option key={e.id} value={e.id}>{e.full_name}{e.designation ? ` · ${e.designation}` : ''}</option>)}
        </Select>
        <Button variant="outline" disabled={!pick} loading={set.isPending} onClick={() => set.mutate({ id: pick, allowed: true })}><Plus />Allow</Button>
      </CardBody>}
      <DataTable rows={q.data} loading={q.isLoading} empty={<EmptyState title="Everyone checks in at the office" />} columns={[
        { key: 'n', header: 'Employee', render: (e) => <span><span className="block font-medium">{e.full_name}</span><span className="text-xs text-muted-foreground">{e.designation}</span></span> },
        { key: 'x', header: '', render: (e) => editable && <Button size="sm" variant="ghost" onClick={() => set.mutate({ id: e.id, allowed: false })}>Remove</Button> },
      ]} />
    </Card>
  )
}
