import { UsersRound } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { z } from 'zod';
import { messageOf } from '@/api/http';
import { useOwnFacilities, type OwnFacility } from '@/api/owner';
import { useAddStaff, useRemoveStaff, useResendInvite, useSetStaffFacilities, useStaff, type StaffMember } from '@/api/ownerBusiness';
import { emailField, fullNameField, pkMobileField } from '@/auth/validation';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { PageTitle, Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Chip, Notice, type Tone } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatAgo } from '@/lib/format';
import { useForm } from '@/lib/useForm';

const staffSchema = z.object({
  fullName: fullNameField,
  email: emailField,
  phone: pkMobileField,
  facilityIds: z.array(z.string()).min(1, 'Choose at least one facility.'),
});

const toggle = (list: string[], item: string) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
const statusTone: Record<StaffMember['status'], Tone> = { active: 'success', invited: 'warning', suspended: 'danger' };
const statusLabel: Record<StaffMember['status'], string> = { active: 'Active', invited: 'Invited', suspended: 'Suspended' };

function FacilityPicker({ facilities, selected, onChange, error }: { facilities: OwnFacility[]; selected: string[]; onChange: (ids: string[]) => void; error?: string }) {
  return (
    <View style={{ gap: 8 }}>
      <Text variant="smallStrong" color="textMuted">
        Works at
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {facilities.map((f) => (
          <Chip key={f.id} label={f.name} selected={selected.includes(f.id)} onPress={() => onChange(toggle(selected, f.id))} />
        ))}
      </View>
      {error && (
        <Text variant="small" color="danger">
          {error}
        </Text>
      )}
    </View>
  );
}

function AddStaff({ facilities, onDone }: { facilities: OwnFacility[]; onDone: () => void }) {
  const toast = useToast();
  const add = useAddStaff();
  const form = useForm({
    schema: staffSchema,
    initial: { fullName: '', email: '', phone: '', facilityIds: facilities.length === 1 ? [facilities[0]!.id] : ([] as string[]) },
    serverFields: { fullName: 'fullName', email: 'email', phone: 'phone', facilityIds: 'facilityIds' },
    onSubmit: async (v) => {
      const member = await add.mutateAsync(v);
      toast(member.status === 'invited' ? `Invitation sent to ${member.email}.` : `${member.fullName} added.`);
      onDone();
    },
  });
  const { values, errors, set, check } = form;
  return (
    <Card style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="heading">Add front-desk staff</Text>
        <Button label="Close" variant="ghost" size="md" onPress={onDone} />
      </View>
      <Input label="Full name" value={values.fullName} onChangeText={(v) => set('fullName', v)} onBlur={() => check('fullName')} error={errors.fullName} autoCapitalize="words" maxLength={80} />
      <Input label="Work email" value={values.email} onChangeText={(v) => set('email', v)} onBlur={() => check('email')} error={errors.email} keyboardType="email-address" autoCapitalize="none" maxLength={255} hint="They get an email to set a password." />
      <Input label="Mobile number" value={values.phone} onChangeText={(v) => set('phone', v)} onBlur={() => check('phone')} error={errors.phone} keyboardType="phone-pad" maxLength={20} />
      <FacilityPicker facilities={facilities} selected={values.facilityIds} onChange={(ids) => set('facilityIds', ids)} error={errors.facilityIds} />
      <Text variant="small" color="textFaint">
        Staff see the schedule and bookings of these venues and can confirm bookings, record payments and mark attendance. They never see money figures or edit venues.
      </Text>
      {form.formError && <Notice>{form.formError}</Notice>}
      <Button label="Send invitation" loading={form.busy} onPress={() => void form.submit()} testID="save-staff" />
    </Card>
  );
}

function StaffCard({ member: m, facilities }: { member: StaffMember; facilities: OwnFacility[] }) {
  const toast = useToast();
  const setFacilities = useSetStaffFacilities();
  const remove = useRemoveStaff();
  const resend = useResendInvite();
  const [editing, setEditing] = useState(false);
  const [ids, setIds] = useState(m.facilities.map((f) => f.id));
  const confirmRemove = () =>
    Alert.alert(`Remove ${m.fullName}?`, 'They are signed out and lose access to your venues at once.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => remove.mutate(m.id, { onSuccess: () => toast(`${m.fullName} was removed.`), onError: (e) => toast(messageOf(e), 'error') }) },
    ]);
  return (
    <Card style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
        <Text variant="strong" style={{ flex: 1 }}>
          {m.fullName}
        </Text>
        <Badge label={statusLabel[m.status]} tone={statusTone[m.status]} />
      </View>
      <Text variant="small" color="textMuted">
        {m.email}
        {m.phone ? ` · ${m.phone}` : ''}
      </Text>
      <Text variant="small" color="textFaint">
        {m.facilities.map((f) => f.name).join(', ')}
        {m.lastActiveAt ? ` · active ${formatAgo(m.lastActiveAt)}` : ''}
      </Text>
      {editing ? (
        <View style={{ gap: 10 }}>
          <FacilityPicker facilities={facilities} selected={ids} onChange={setIds} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button label="Cancel" variant="secondary" size="md" onPress={() => { setIds(m.facilities.map((f) => f.id)); setEditing(false); }} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label="Save"
                size="md"
                disabled={!ids.length}
                loading={setFacilities.isPending}
                onPress={() => setFacilities.mutate({ staffId: m.id, facilityIds: ids }, { onSuccess: () => { toast('Venues updated.'); setEditing(false); }, onError: (e) => toast(messageOf(e), 'error') })}
              />
            </View>
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button label="Venues" variant="secondary" size="md" onPress={() => setEditing(true)} />
          </View>
          {m.status === 'invited' && (
            <View style={{ flex: 1 }}>
              <Button label="Resend" variant="secondary" size="md" loading={resend.isPending} onPress={() => resend.mutate(m.id, { onSuccess: () => toast(`Invitation sent again to ${m.email}.`), onError: (e) => toast(messageOf(e), 'error') })} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Button label="Remove" variant="danger" size="md" loading={remove.isPending} onPress={confirmRemove} />
          </View>
        </View>
      )}
    </Card>
  );
}

/** Owners: the front-desk staff of their own venues. */
export default function StaffScreen() {
  const staff = useStaff();
  const facilities = useOwnFacilities();
  const [adding, setAdding] = useState(false);
  const failed = staff.error ?? facilities.error;
  if (!staff.data || !facilities.data)
    return <Screen>{failed ? <ErrorState error={failed} onRetry={() => void Promise.all([staff.refetch(), facilities.refetch()])} /> : <LoadingCards />}</Screen>;
  return (
    <Screen onRefresh={staff.refetch}>
      <PageTitle title="Staff" subtitle="Front-desk accounts for your venues" />
      {!facilities.data.length ? (
        <Notice tone="info">Add a facility first; staff work at one or more of your venues.</Notice>
      ) : adding ? (
        <AddStaff facilities={facilities.data} onDone={() => setAdding(false)} />
      ) : (
        <Button label="Add staff" size="md" onPress={() => setAdding(true)} testID="add-staff" />
      )}
      {staff.data.length ? (
        staff.data.map((m) => <StaffCard key={m.id} member={m} facilities={facilities.data} />)
      ) : (
        <EmptyState icon={UsersRound} title="No staff yet" message="Add someone to run the front desk: today’s schedule, bookings and check-ins." />
      )}
    </Screen>
  );
}
