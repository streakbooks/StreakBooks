// Fixture stand-in for the company permission hint; ?nobilling simulates a user without billing.manage.
const params = new URLSearchParams(location.search);
export function useCanDo(permission: string): boolean {
  return permission !== "billing.manage" || !params.has("nobilling");
}
export function useCan() {
  return { can: useCanDo, role: "owner", ready: true };
}
