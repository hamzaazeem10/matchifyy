import { Badge } from '@/components/ui/Badge';
import type { AdminApproval } from '@/types';

export function ApprovalBadge({ approval }: { approval: AdminApproval }) {
  if (approval === 'pending')
    return (
      <Badge tone="warning" dot>
        Awaiting approval
      </Badge>
    );
  if (approval === 'rejected')
    return (
      <Badge tone="danger" dot>
        Rejected
      </Badge>
    );
  return (
    <Badge tone="brand" dot>
      Approved
    </Badge>
  );
}

export function UserStatusBadge({ status }: { status: 'active' | 'suspended' | 'deactivated' }) {
  if (status === 'deactivated') return <Badge dot>Closed</Badge>;
  return status === 'active' ? (
    <Badge tone="brand" dot>
      Active
    </Badge>
  ) : (
    <Badge tone="danger" dot>
      Suspended
    </Badge>
  );
}
