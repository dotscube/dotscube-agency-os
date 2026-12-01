import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Coffee, LogIn, LogOut, MapPin } from 'lucide-react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { unwrap } from '@/lib/query'
import { fmtMinutes, fmtTime } from '@/lib/utils'
import type { AttendanceBreak, AttendanceRecord, OfficeLocation } from '@/lib/types'
import { fmtDistance, getPosition, type Position } from '@/lib/geo'
import { useAuth } from '@/features/auth/AuthProvider'
import { Button, Card, CardBody, CardHeader, Skeleton, StatusBadge } from '@/components/ui'

/** A completed day below the half-day threshold is shown as 'short hours' rather than 'absent'. */
export const attendanceLabel = (r: { status: string; check_out_at: string | null }) => (r.status === 'absent' && r.check_out_at ? 'short_hours' : r.status)

/** yyyy-MM-dd for "now" in the organization's timezone. */
export function orgToday(timeZone = 'Asia/Kolkata', now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export function useTodayAttendance() {
  const { employee, org } = useAuth()
  return useQuery({
    queryKey: ['attendance', 'today', employee?.id], enabled: Boolean(employee),
    queryFn: async () => {
      // an open check-in from the last 20h (mirrors the server rule), otherwise today's record in the org timezone
      const since = new Date(Date.now() - 20 * 3600_000).toISOString()
      const today = orgToday(org?.timezone)
      const recs = unwrap(await supabase.from('attendance_records').select('*').eq('employee_id', employee!.id)
        .or(`and(check_out_at.is.null,check_in_at.gte.${since}),work_date.eq.${today}`)
        .order('check_in_at', { ascending: false }).limit(2)) as AttendanceRecord[]
      const rec = recs.find((r) => !r.check_out_at) ?? recs[0] ?? null
      const breaks = rec ? unwrap(await supabase.from('attendance_breaks').select('*').eq('record_id', rec.id)) as AttendanceBreak[] : []
      return { rec, openBreak: breaks.find((b) => !b.end_at) ?? null }
    },
  })
}

export function useOfficeLocations() {
  return useQuery({ queryKey: ['office_locations'], staleTime: 5 * 60_000,
    queryFn: async () => unwrap(await supabase.from('office_locations').select('*').order('name')) as OfficeLocation[] })
}

type Punch = 'attendance_check_in' | 'attendance_check_out' | 'attendance_break_start' | 'attendance_break_end'

export function TodayAttendanceCard() {
  const qc = useQueryClient()
  const { employee } = useAuth()
  const { data, isLoading } = useTodayAttendance()
  const offices = (useOfficeLocations().data ?? []).filter((o) => o.is_active)
  const exempt = Boolean(employee?.attendance_anywhere)
  const needsLocation = offices.length > 0 && !exempt
  const [locating, setLocating] = useState(false)
  const act = useMutation({
    mutationFn: async (fn: Punch) => {
      if (fn === 'attendance_check_in' || fn === 'attendance_check_out') {
        let pos: Position | null = null
        if (offices.length > 0) {
          setLocating(true)
          try { pos = await getPosition() } catch (e) { if (needsLocation) throw e } finally { setLocating(false) }
        }
        return unwrap(await supabase.rpc(fn, pos ? { p_lat: pos.lat, p_lng: pos.lng, p_accuracy: pos.accuracy } : {}))
      }
      return unwrap(await supabase.rpc(fn))
    },
    onSuccess: (_d, fn) => {
      toast.success({ attendance_check_in: 'Checked in', attendance_check_out: 'Checked out', attendance_break_start: 'Break started', attendance_break_end: 'Welcome back' }[fn])
      qc.invalidateQueries({ queryKey: ['attendance'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
  const rec = data?.rec
  const open = rec && !rec.check_out_at
  return (
    <Card>
      <CardHeader title="Today's attendance" description={needsLocation
          ? <span className="flex items-center gap-1"><MapPin className="size-3.5" />Check in and out at the office ({offices.map((o) => `${o.name}, within ${o.radius_m} m`).join(' or ')}). Your location is checked each time.</span>
          : exempt && offices.length > 0 ? 'You can check in from anywhere; your location is still recorded.' : 'Times are recorded by the server, not your device.'}
        action={rec && <StatusBadge value={attendanceLabel(rec)} />} />
      <CardBody>
        {isLoading ? <Skeleton className="h-12" /> : (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <dl className="grid grid-cols-3 gap-6 text-sm">
              <div><dt className="text-muted-foreground">Check-in</dt><dd className="font-medium">{rec ? fmtTime(rec.check_in_at) : '—'}</dd>
                {rec?.check_in_distance_m != null && <dd className="text-xs text-muted-foreground">{fmtDistance(rec.check_in_distance_m)} from office</dd>}</div>
              <div><dt className="text-muted-foreground">Check-out</dt><dd className="font-medium">{rec?.check_out_at ? fmtTime(rec.check_out_at) : '—'}</dd></div>
              <div><dt className="text-muted-foreground">{rec?.late_minutes ? 'Late by' : 'Worked'}</dt>
                <dd className="font-medium">{rec?.late_minutes ? fmtMinutes(rec.late_minutes) : fmtMinutes(rec?.worked_minutes)}</dd></div>
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              {locating && <span className="text-sm text-muted-foreground">Finding your location…</span>}
              {!rec && <Button onClick={() => act.mutate('attendance_check_in')} loading={act.isPending}><LogIn />Check in</Button>}
              {open && (data?.openBreak
                ? <Button variant="outline" onClick={() => act.mutate('attendance_break_end')} loading={act.isPending}><Coffee />End break</Button>
                : <Button variant="outline" onClick={() => act.mutate('attendance_break_start')} loading={act.isPending}><Coffee />Start break</Button>)}
              {open && <Button onClick={() => act.mutate('attendance_check_out')} loading={act.isPending}><LogOut />Check out</Button>}
              {rec?.check_out_at && <p className="text-sm text-muted-foreground">Done for today.</p>}
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  )
}
