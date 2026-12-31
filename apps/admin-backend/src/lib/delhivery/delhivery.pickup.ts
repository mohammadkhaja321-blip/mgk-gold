import { delhiveryRequest } from "./delhivery.client";

export interface PickupRequestInput {
  pickupLocation: string;
  pickupDate: string; // YYYY-MM-DD
  pickupTime: string; // HH:mm:ss
  expectedPackageCount: number;
}

/**
 * Official Delhivery Pickup Request Creation API:
 *   POST /fm/request/new/
 * Batches multiple manifested shipments under one pickup request.
 */
export async function createDelhiveryPickupRequest(input: PickupRequestInput) {
  const body = {
    pickup_time: input.pickupTime,
    pickup_date: input.pickupDate,
    pickup_location: input.pickupLocation,
    expected_package_count: Math.max(1, Math.floor(input.expectedPackageCount)),
  };
  const { data } = await delhiveryRequest<{
    pickup_id?: number | string;
    incoming_center_name?: string;
    pickup_date?: string;
    pickup_time?: string;
    success?: boolean;
    pr_exist?: boolean;
    [k: string]: unknown;
  }>({
    method: "POST",
    path: "/fm/request/new/",
    jsonBody: body,
    retryable: false,
  });
  return {
    request: body,
    response: data,
    providerPickupId: data?.pickup_id ? String(data.pickup_id) : null,
  };
}
