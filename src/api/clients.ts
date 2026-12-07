import type { Client, ClientInput } from "../types/client";
import { invokeCommand } from "./client";

export function listClients(search?: string, includeArchived?: boolean): Promise<Client[]> {
  return invokeCommand<Client[]>("list_clients", {
    search: search?.trim() ? search.trim() : null,
    ...(includeArchived ? { includeArchived: true } : {}),
  });
}

export function getClient(id: number): Promise<Client> {
  return invokeCommand<Client>("get_client", { id });
}

export function createClient(input: ClientInput): Promise<Client> {
  return invokeCommand<Client>("create_client", { input });
}

export function updateClient(id: number, input: ClientInput): Promise<Client> {
  return invokeCommand<Client>("update_client", { id, input });
}

export function archiveClient(id: number): Promise<void> {
  return invokeCommand<void>("archive_client", { id });
}

export function unarchiveClient(id: number): Promise<Client> {
  return invokeCommand<Client>("unarchive_client", { id });
}
