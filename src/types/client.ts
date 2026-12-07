export interface Client {
  id: number;
  name: string;
  phone: string;
  document: string | null;
  email: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface ClientInput {
  name: string;
  phone?: string | null;
  document?: string | null;
  email?: string | null;
  notes?: string | null;
}
