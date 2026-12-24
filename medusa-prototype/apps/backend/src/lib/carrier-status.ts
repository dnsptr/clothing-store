export const statuses: Record<string, string> = {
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
