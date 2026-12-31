import { delhiveryRequest } from "./delhivery.client";

export interface WarehousePayload {
  name: string;
  email?: string;
  phone: string;
  address: string;
  city: string;
  country?: string;
  pin: string;
  return_address?: string;
  return_pin?: string;
  return_city?: string;
  return_state?: string;
  return_country?: string;
}

/**
 * Official Delhivery Client Warehouse Creation API:
 *   POST /api/backend/clientwarehouse/create/
 * Note: `name` must match pickup_location EXACTLY (case & spaces) when manifesting shipments.
 */
export async function createDelhiveryWarehouse(payload: WarehousePayload) {
  const body = {
    name: payload.name,
    email: payload.email || "",
    phone: payload.phone,
    address: payload.address,
    city: payload.city,
    country: payload.country || "India",
    pin: payload.pin,
    return_address: payload.return_address || payload.address,
    return_pin: payload.return_pin || payload.pin,
    return_city: payload.return_city || payload.city,
    return_state: payload.return_state || "",
    return_country: payload.return_country || payload.country || "India",
  };
  const { data } = await delhiveryRequest<Record<string, unknown>>({
    method: "POST",
    path: "/api/backend/clientwarehouse/create/",
    jsonBody: body,
    retryable: false,
  });
  return { request: body, response: data };
}

/**
 * Official Delhivery Client Warehouse Updation API:
 *   POST /api/backend/clientwarehouse/edit/
 */
export async function updateDelhiveryWarehouse(payload: {
  name: string;
  registered_name?: string;
  address?: string;
  pin?: string;
  phone?: string;
}) {
  const body = {
    name: payload.name,
    registered_name: payload.registered_name || payload.name,
    ...(payload.address ? { address: payload.address } : {}),
    ...(payload.pin ? { pin: payload.pin } : {}),
    ...(payload.phone ? { phone: payload.phone } : {}),
  };
  const { data } = await delhiveryRequest<Record<string, unknown>>({
    method: "POST",
    path: "/api/backend/clientwarehouse/edit/",
    jsonBody: body,
    retryable: false,
  });
  return { request: body, response: data };
}
