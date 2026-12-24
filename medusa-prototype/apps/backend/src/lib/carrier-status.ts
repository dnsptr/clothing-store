export const statuses: Record<string, string> = {
  PICKUP_READY: "Готов к самовывозу",
  VALIDATING_ERROR: "Не удалось оформить доставку", DELIVERY_PROCESSING_STARTED: "Готовится к отправке",
  SORTING_CENTER_LOADED: "Заявка подтверждена", SORTING_CENTER_PREPARED: "Готово к отправке со склада",
  SORTING_CENTER_TRANSMITTED: "В пути", DELIVERY_TRANSPORTATION: "В пути",
  DELIVERY_AT_START: "Готовится к передаче получателю", DELIVERY_AT_START_SORT: "В городе получателя",
  DELIVERY_ATTEMPT_FAILED: "Не удалось вручить", PARTICULARLY_DELIVERED: "Частично выдано",
  DELIVERY_TIME_INTERVALS_UPDATED: "Время доставки изменилось", CONFIRMATION_CODE_RECEIVED: "Код получен",
  RETURN_TRANSPORTATION_STARTED: "Возвращается в магазин", RETURN_ARRIVED_DELIVERY: "На складе возвратов",
  RETURN_READY_FOR_PICKUP: "Ожидает передачи магазину", SORTING_CENTER_RETURN_STARTED: "Возвращается в магазин",
  ACCEPTED_AT_SHIPMENT_WAREHOUSE: "Принято на складе", ACCEPTED_AT_SORTING_CENTER: "В сортировочном центре",
  SENT_TO_TRANSIT_CITY: "В пути", ARRIVED_AT_TRANSIT_CITY: "В пути", ACCEPTED_AT_TRANSIT_WAREHOUSE: "В пути",
  ACCEPTED_AT_RECIPIENT_CITY_WAREHOUSE: "В городе получателя", READY_FOR_SHIPMENT_IN_TRANSIT_CITY: "В пути",
  SENT_TO_SENDER_CITY: "Возвращается в магазин", POSTOMAT_POSTED: "В постамате",
  CREATED: "Заявка создана", ACCEPTED: "Заявка принята", RECEIVED_AT_SHIPMENT_WAREHOUSE: "Принято на складе",
  READY_FOR_SHIPMENT_IN_SENDER_CITY: "Готово к отправке", SENT_TO_RECIPIENT_CITY: "В пути",
  ACCEPTED_AT_PICK_UP_POINT: "В пункте выдачи", DELIVERY_ARRIVED_PICKUP_POINT: "В пункте выдачи",
  DELIVERY_TRANSPORTATION_RECIPIENT: "У курьера", TAKEN_BY_COURIER: "У курьера",
  DELIVERY_DELIVERED: "Вручено", DELIVERED: "Вручено", CANCELLED: "Отменено перевозчиком",
  REMOVED: "Отменено перевозчиком", RETURN_RETURNED: "Возвращено в магазин",
  SORTING_CENTER_RETURN_RETURNED: "Возвращено в магазин", DELIVERY_TRANSMITTED_TO_RECIPIENT: "Передано получателю",
  ARRIVED_AT_DESTINATION_CITY: "В городе получателя", READY_FOR_RECEIPT: "Можно забирать",
  NOT_DELIVERED: "Не удалось вручить", IN_TRANSIT: "В пути", SORTING_CENTER_AT_START: "В сортировочном центре",
};

export const yandexCompleted = new Set(["DELIVERY_DELIVERED", "DELIVERY_TRANSMITTED_TO_RECIPIENT", "RETURN_RETURNED", "SORTING_CENTER_RETURN_RETURNED"]);

export type DeliveryStage = "preparing" | "transit" | "ready" | "delivered" | "cancelled" | "returning" | "returned" | "attention";

const stages: Record<DeliveryStage, string[]> = {
  preparing: ["CREATED", "ACCEPTED", "DELIVERY_PROCESSING_STARTED", "SORTING_CENTER_LOADED"],
  transit: ["SORTING_CENTER_AT_START", "SORTING_CENTER_PREPARED", "SORTING_CENTER_TRANSMITTED",
    "DELIVERY_TRANSPORTATION", "DELIVERY_AT_START", "DELIVERY_AT_START_SORT", "DELIVERY_TRANSPORTATION_RECIPIENT",
    "RECEIVED_AT_SHIPMENT_WAREHOUSE", "ACCEPTED_AT_SHIPMENT_WAREHOUSE", "ACCEPTED_AT_SORTING_CENTER",
    "SENT_TO_RECIPIENT_CITY", "SENT_TO_TRANSIT_CITY", "ARRIVED_AT_TRANSIT_CITY", "ACCEPTED_AT_TRANSIT_WAREHOUSE",
    "ACCEPTED_AT_RECIPIENT_CITY_WAREHOUSE", "READY_FOR_SHIPMENT_IN_SENDER_CITY", "READY_FOR_SHIPMENT_IN_TRANSIT_CITY",
    "TAKEN_BY_COURIER", "ARRIVED_AT_DESTINATION_CITY", "IN_TRANSIT"],
  ready: ["DELIVERY_ARRIVED_PICKUP_POINT", "ACCEPTED_AT_PICK_UP_POINT", "READY_FOR_RECEIPT", "POSTOMAT_POSTED", "PICKUP_READY"],
  delivered: ["DELIVERY_TRANSMITTED_TO_RECIPIENT", "DELIVERY_DELIVERED", "DELIVERED"],
  cancelled: ["REMOVED", "CANCELLED"],
  returning: ["RETURN_TRANSPORTATION_STARTED", "RETURN_ARRIVED_DELIVERY", "RETURN_READY_FOR_PICKUP",
    "SORTING_CENTER_RETURN_STARTED", "SENT_TO_SENDER_CITY"],
  returned: ["RETURN_RETURNED", "SORTING_CENTER_RETURN_RETURNED"],
  attention: ["NOT_DELIVERED", "PARTICULARLY_DELIVERED", "DELIVERY_ATTEMPT_FAILED", "VALIDATING_ERROR"],
};

export function deliveryStage(code: string) {
  return (Object.keys(stages) as DeliveryStage[]).find(stage => stages[stage].includes(code));
}
