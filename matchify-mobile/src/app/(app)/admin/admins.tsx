import { Plus, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { messageOf } from '@/api/http';
import { useAdminAccountChange, useAdminAccounts, type AdminAccount } from '@/api/more';
import { useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Input, PasswordInput } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Badge, Card, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { formatStamp } from '@/lib/format';

type Form = { fullName: string; email: string; password: string; confirm: string };
const EMPTY: Form = { fullName: '', email: '', password: '', confirm: '' };

/** The API's rules for a junior admin's first password (matchify-web AdminAdmins). */
function passwordProblem(p: string): string | null {
  if (p.length < 8) return 'Use at least 8 characters.';
  const kinds = Number(/[a-z]/.test(p) && /[A-Z]/.test(p)) + Number(/\d/.test(p)) + Number(/[^A-Za-z0-9]/.test(p));
  return kinds < 2 ? 'Mix upper and lower case, numbers or symbols.' : null;
}

function AddAdmin({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const { add } = useAdminAccountChange();
  const [f, setF] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Partial<Form>>({});
  const set = (k: keyof Form, v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = () => {
    const e: Partial<Form> = {};
    if (f.fullName.trim().length < 2) e.fullName = 'Enter their full name.';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) e.email = 'Enter a valid email address.';
    const weak = passwordProblem(f.password);
    if (weak) e.password = weak;
    if (!f.confirm) e.confirm = 'Type the password again.';
    else if (f.confirm !== f.password) e.confirm = 'The passwords don’t match.';
    setErrors(e);
    if (Object.keys(e).length) return;
    add.mutate(
      { fullName: f.fullName.trim(), email: f.email.trim().toLowerCase(), password: f.password },
      {
        onSuccess: (a) => {
          toast(`${a.fullName} can now sign in as an admin`);
          onDone();
        },
        onError: (err) => toast(messageOf(err), 'error'),
      },
    );
  };
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="heading">New admin</Text>
        <Button label="Close" variant="ghost" size="md" onPress={onDone} />
      </View>
      <Input label="Full name" value={f.fullName} onChangeText={(v) => set('fullName', v)} error={errors.fullName} autoCapitalize="words" maxLength={100} />
      <Input label="Email" value={f.email} onChangeText={(v) => set('email', v)} error={errors.email} autoCapitalize="none" keyboardType="email-address" maxLength={254} />
      <PasswordInput label="First password" value={f.password} onChangeText={(v) => set('password', v)} error={errors.password} hint="They can change it after signing in." />
      <PasswordInput label="Password again" value={f.confirm} onChangeText={(v) => set('confirm', v)} error={errors.confirm} />
      <Button label="Add admin" loading={add.isPending} onPress={submit} />
    </Card>
  );
}

/** Admin accounts: the main admin adds and removes junior admins (website: Admin → Admins). */
export default function AdminAdmins() {
  const me = useUser();
  const toast = useToast();
  const main = me.admin_level !== 'junior';
  const { data, error, refetch } = useAdminAccounts();
  const { remove } = useAdminAccountChange();
  const [adding, setAdding] = useState(false);
  const confirmRemove = (a: AdminAccount) =>
    Alert.alert(`Remove ${a.fullName}?`, 'They are signed out and can no longer sign in as an admin.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => remove.mutate(a.id, { onSuccess: () => toast(`${a.fullName} is no longer an admin`), onError: (e) => toast(messageOf(e), 'error') }) },
    ]);
  return (
    <Screen onRefresh={refetch}>
      {main ? adding ? <AddAdmin onDone={() => setAdding(false)} /> : <Button label="Add an admin" icon={Plus} onPress={() => setAdding(true)} /> : <Notice tone="info">Only the main admin can add or remove admins.</Notice>}
      {data ? (
        data.length ? (
          data.map((a) => (
            <Card key={a.id} style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Badge label={a.level === 'main' ? 'Main admin' : 'Admin'} tone={a.level === 'main' ? 'brand' : 'neutral'} />
                {a.status === 'suspended' && <Badge label="Suspended" tone="danger" />}
                {a.id === me.id && <Badge label="You" tone="info" />}
              </View>
              <Text variant="strong">{a.fullName}</Text>
              <Text variant="small" color="textMuted">
                {a.email} · since {formatStamp(a.joinedAt)}
              </Text>
              {main && a.level === 'junior' && <Button label="Remove" variant="danger" size="md" onPress={() => confirmRemove(a)} />}
            </Card>
          ))
        ) : (
          <EmptyState icon={ShieldCheck} title="No admins" message="Admin accounts appear here." />
        )
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingCards />
      )}
    </Screen>
  );
}
