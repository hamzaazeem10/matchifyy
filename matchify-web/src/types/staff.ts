/** Someone who works the front desk at one or more of the owner's facilities. */
export interface StaffMember {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  facilities: { id: string; name: string }[];
  addedAt: string;
  /** invited = hasn't chosen a password / signed in yet. */
  status: 'invited' | 'active' | 'suspended';
  lastActiveAt?: string;
}

export interface StaffInput {
  fullName: string;
  email: string;
  phone: string;
  facilityIds: string[];
}
