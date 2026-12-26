export type Language = 'da' | 'en';

export interface User {
  name: string;
  email: string;
  is_staff: boolean;
}

export interface Session {
  user: User | null;
  language: Language;
  csrf: string;
}

export interface Treatment {
  id: number;
  name: string;
  description: string;
  duration_minutes: number;
  price_dkk: string;
}

export interface Therapist {
  id: number;
  name: string;
}

export interface Catalog {
  treatments: Treatment[];
  therapists: Therapist[];
  timezone: string;
  cancellation_hours: number;
  horizon_days: number;
}

export const profileFields = ['title', 'introduction', 'biography', 'approach', 'qualifications'] as const;
export type ProfileContent = Partial<Record<(typeof profileFields)[number], string>>;

export interface Profile {
  display_name: string;
  photo_url: string;
  content: ProfileContent;
}

export interface Slot {
  starts_at: string;
  label: string;
}

export type BookingStatus = 'confirmed' | 'cancelled';

export interface Booking {
  id: string;
  treatment: string;
  starts_at: string;
  price_dkk: string;
  status: BookingStatus;
  can_cancel: boolean;
}

export interface AdminTreatment {
  id: number;
  slug: string;
  names: Partial<Record<Language, string>>;
  descriptions: Partial<Record<Language, string>>;
  duration_minutes: number;
  price_dkk: string;
  active: boolean;
}

export interface AdminTherapist extends Therapist {
  active: boolean;
}

export interface AdminHours {
  therapist_id: number;
  weekday: number;
  opens: string;
  closes: string;
}

/** customer_name is null for time off. */
export interface AdminBooking {
  id: string;
  customer_name: string | null;
  customer_email: string | null;
  treatment: string;
  therapist: string;
  starts_at: string;
  ends_at: string;
  price_dkk: string;
  status: BookingStatus;
}

export interface AdminData {
  email_pending: number;
  profile: { display_name: string; photo_url: string; translations: Partial<Record<Language, ProfileContent>> };
  treatments: AdminTreatment[];
  therapists: AdminTherapist[];
  hours: AdminHours[];
  bookings: AdminBooking[];
  customers: User[];
}
