"use client";

import { useEffect, useRef, useState } from "react";
import { useAnalyticsPreference } from "@/components/Metrica";
import { trackCheckoutStart } from "@/lib/metrica";
import ProductPhoto from "../../components/ProductPhoto";
import Link from "next/link";
import { CheckoutError, useCart } from "../../context/CartContext";
import { useCatalog } from "../../context/CatalogContext";
import { productImageSrc } from "../../lib/assets";
import { formatPrice, formatPriceOrUnknown } from "../../lib/format";
import { isCheckoutEnabled, medusaPaymentProviderId, TBANK_PAYMENT_PROVIDER_ID, type MedusaShippingOption } from "../../lib/medusa";
import PickupPicker from "./PickupPicker";
import PaymentMethods from "./PaymentMethods";
import { mustReviewDeliveryQuote, type DeliveryQuoteConfirmation } from "../../lib/paymentSessionPolicy";
import { rememberPaymentReturnContext } from "../../lib/paymentReturnContext";
import {
  type CdekCity,
  type CdekDeliveryPoint,
  searchCdekCities,
  fetchCdekDeliveryPoints,
  MARIO_MIKKE_PICKUP_STORES,
} from "../../lib/cdek";
import {
  type YandexCity,
  type YandexDeliveryPoint,
  searchYandexCities,
  fetchYandexDeliveryPoints,
} from "../../lib/yandex-delivery";
import { DEFAULT_RECOMMENDATION_SIZE, findAddableVariant, selectableSizes } from "../../lib/shop";
import styles from "./checkout.module.css";

export type DeliveryType =
  | "yandex-pvz"
  | "cdek-pvz"
  | "cdek-courier"
  | "pickup-store"
  | "own-courier-mkad";

const DELIVERY_MODES = [
  { type: "yandex-pvz", label: "Яндекс Маркет", subtitle: "ПВЗ и постаматы" },
  { type: "cdek-pvz", label: "СДЭК ПВЗ", subtitle: "Пункт или постамат" },
  { type: "cdek-courier", label: "СДЭК Курьер", subtitle: "До двери" },
  { type: "own-courier-mkad", label: "Курьер по Москве", subtitle: "Внутри МКАД" },
  { type: "pickup-store", label: "Самовывоз", subtitle: "Сборка 1–2 рабочих дня" },
] as const satisfies readonly { readonly type: DeliveryType; readonly label: string; readonly subtitle: string }[];

function findShippingOption(
  deliveryType: DeliveryType,
  shippingOptions: readonly MedusaShippingOption[] | null,
): MedusaShippingOption | undefined {
  return shippingOptions?.find((option) => option.type?.code === deliveryType);
}

function firstAvailableDeliveryType(
  shippingOptions: readonly MedusaShippingOption[] | null,
): DeliveryType | undefined {
  return DELIVERY_MODES.find((mode) => findShippingOption(mode.type, shippingOptions))?.type;
}

// ── Validation helpers ────────────────────────────────────────────────────────

/** Strip spaces, parentheses and dashes, then return +7XXXXXXXXXX or null. */
function normalizePhone(raw: string): string | null {
  const stripped = raw.replace(/[\s()\-]/g, "");
  if (/^(\+7|8)\d{10}$/.test(stripped)) {
    // Normalise 8-prefixed numbers to +7
    return stripped.startsWith("8") ? "+7" + stripped.slice(1) : stripped;
  }
  return null;
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

type FormFields = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  city: string;
  address: string;
  apartment: string;
  zip: string;
  comment: string;
};

type FormErrors = Record<string, string>;

/**
 * Validate all relevant fields based on selected delivery type.
 */
function validateForm(
  form: FormFields,
  deliveryType: DeliveryType,
  selectedPvz: CdekDeliveryPoint | null,
  selectedStoreId: string,
  deliveryCity: string,
  cdekCityCode: number | null,
  selectedYandexPvz: YandexDeliveryPoint | null,
  yandexDeliveryCity: string,
  yandexGeoId: number | null,
): FormErrors {
  const errors: FormErrors = {};

  if (!form.firstName.trim()) {
    errors.firstName = "Введите имя";
  }

  if (!form.lastName.trim()) {
    errors.lastName = "Введите фамилию";
  }

  if (!form.email.trim()) {
    errors.email = "Введите email";
  } else if (!isValidEmail(form.email)) {
    errors.email = "Неверный формат email";
  }

  if (!form.phone.trim()) {
    errors.phone = "Введите телефон";
  } else if (normalizePhone(form.phone) === null) {
    errors.phone = "Введите номер в формате +7XXXXXXXXXX или 8XXXXXXXXXX";
  }

  if (deliveryType === "yandex-pvz") {
    if (!yandexDeliveryCity.trim() || yandexGeoId === null) {
      errors.yandexCity = "Выберите город из списка";
    }
    if (!selectedYandexPvz) {
      errors.yandexPvz = "Выберите пункт выдачи Яндекс Маркет";
    }
  } else if (deliveryType === "cdek-pvz") {
    if (!deliveryCity.trim()) {
      errors.city = "Введите город получения";
    }
    if (cdekCityCode === null) {
      errors.city = "Выберите город из списка";
    }
    if (!selectedPvz) {
      errors.pvz = "Выберите пункт выдачи СДЭК";
    }
  } else if (deliveryType === "cdek-courier") {
    if (!deliveryCity.trim()) {
      errors.city = "Введите город доставки";
    }
    if (cdekCityCode === null) {
      errors.city = "Выберите город из списка";
    }
    if (!form.address.trim()) {
      errors.address = "Введите улицу и дом";
    }
    if (!form.zip.trim()) {
      errors.zip = "Введите индекс";
    } else if (!/^\d{6}$/.test(form.zip)) {
      errors.zip = "Индекс: 6 цифр";
    }
  } else if (deliveryType === "own-courier-mkad") {
    if (!form.city.trim()) {
      errors.city = "Введите город доставки";
    }
    if (!form.address.trim()) {
      errors.address = "Введите улицу и дом";
    }
    if (!form.zip.trim()) {
      errors.zip = "Введите индекс";
    } else if (!/^\d{6}$/.test(form.zip)) {
      errors.zip = "Индекс: 6 цифр";
    }
  } else if (deliveryType === "pickup-store") {
    if (!selectedStoreId) {
      errors.pickupStore = "Выберите магазин для самовывоза";
    }
  }

  return errors;
}

/** Validate a single field on blur, returning an error string or "". */
function validateField(name: keyof FormFields, value: string): string {
  switch (name) {
    case "firstName":
      return value.trim() ? "" : "Введите имя";
    case "lastName":
      return value.trim() ? "" : "Введите фамилию";
    case "email":
      if (!value.trim()) return "Введите email";
      return isValidEmail(value) ? "" : "Неверный формат email";
    case "phone":
      if (!value.trim()) return "Введите телефон";
      return normalizePhone(value) !== null ? "" : "Введите номер в формате +7XXXXXXXXXX или 8XXXXXXXXXX";
    case "city":
      return value.trim() ? "" : "Введите город";
    case "zip":
      if (!value.trim()) return "Введите индекс";
      return /^\d{6}$/.test(value) ? "" : "Индекс: 6 цифр";
    case "address":
      return value.trim() ? "" : "Введите адрес";
    default:
      return "";
  }
}

// ─────────────────────────────────────────────────────────────────────────────

export default function CheckoutClient({ publication }: { publication: string }) {
  const { products } = useCatalog();
  const {
    cartItems,
    cartShippingTotal,
    cartTotal,
    addToCart,
    completeCheckout,
    getShippingOptions,
    getYandexDeliveryQuote,
    checkOwnCourierAvailability,
    prepareCheckout,
    updateQuantity,
    removeFromCart,
  } = useCart();

  // Способы доставки Medusa
  const [shippingOptions, setShippingOptions] = useState<MedusaShippingOption[] | null>(null);
  const [shippingOptionsFailed, setShippingOptionsFailed] = useState(false);
  const [isCheckingOwnCourier, setIsCheckingOwnCourier] = useState(false);
  const [ownCourierMessage, setOwnCourierMessage] = useState("");
  const ownCourierRequestRef = useRef(0);
  const [hasConsented, setHasConsented] = useState(false);
  const [readPrivacy, setReadPrivacy] = useState(false);

  // Delivery module state
  const [deliveryType, setDeliveryType] = useState<DeliveryType>("yandex-pvz");
  const [deliveryCity, setDeliveryCity] = useState("Москва");
  const [cdekCityCode, setCdekCityCode] = useState<number | null>(44);
  const [citySuggestions, setCitySuggestions] = useState<CdekCity[]>([]);
  const [showCityDropdown, setShowCityDropdown] = useState(false);
  const citySearchTimeout = useRef<NodeJS.Timeout | null>(null);
  const cityWrapperRef = useRef<HTMLDivElement>(null);

  // Yandex Delivery PVZ state
  const [yandexDeliveryCity, setYandexDeliveryCity] = useState("");
  const [yandexGeoId, setYandexGeoId] = useState<number | null>(null);
  const [yandexCitySuggestions, setYandexCitySuggestions] = useState<YandexCity[]>([]);
  const [showYandexCityDropdown, setShowYandexCityDropdown] = useState(false);
  const yandexCitySearchTimeout = useRef<NodeJS.Timeout | null>(null);
  const yandexCitySearchRequestRef = useRef(0);
  const yandexPvzRequestRef = useRef(0);
  const yandexCityWrapperRef = useRef<HTMLDivElement>(null);
  const [selectedYandexCity, setSelectedYandexCity] = useState<YandexCity | null>(null);
  const [yandexCitySearchFailed, setYandexCitySearchFailed] = useState(false);
  const [yandexPvzList, setYandexPvzList] = useState<YandexDeliveryPoint[]>([]);
  const [loadedYandexGeoId, setLoadedYandexGeoId] = useState<number | null>(null);
  const [isLoadingYandexPvz, setIsLoadingYandexPvz] = useState(false);
  const [yandexPvzFailed, setYandexPvzFailed] = useState(false);
  const [selectedYandexPvz, setSelectedYandexPvz] = useState<YandexDeliveryPoint | null>(null);
  const [yandexQuote, setYandexQuote] = useState<{
    stationId: string; geoId: number; items: typeof cartItems; amount: number;
  } | null>(null);
  const [yandexQuoteError, setYandexQuoteError] = useState<{
    stationId: string; geoId: number; items: typeof cartItems;
  } | null>(null);

  // PVZ state
  const [pvzList, setPvzList] = useState<CdekDeliveryPoint[]>([]);
  const [isLoadingPvz, setIsLoadingPvz] = useState(false);
  const [selectedPvz, setSelectedPvz] = useState<CdekDeliveryPoint | null>(null);
  const [pvzFailed, setPvzFailed] = useState(false);


  // Pickup Store state
  const [selectedStoreId, setSelectedStoreId] = useState(MARIO_MIKKE_PICKUP_STORES[0].id);

  const [form, setForm] = useState<FormFields>({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    city: "Москва",
    address: "",
    apartment: "",
    zip: "",
    comment: "",
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const [submitMessage, setSubmitMessage] = useState("");
  const [orderId, setOrderId] = useState<string | null>(null);
  const [recommendationSizes, setRecommendationSizes] = useState<Record<string, string>>({});

  // Recommend products not already in cart
  const cartIds = cartItems.map((i) => i.product.id);
  const recommendations = products.filter((p) => !cartIds.includes(p.id)).slice(0, 3);

  const hasCartItems = cartItems.length > 0;
  const preference = useAnalyticsPreference();
  const reportedCheckoutStart = useRef(false);
  useEffect(() => {
    if (preference === "analytics" && hasCartItems && !reportedCheckoutStart.current && trackCheckoutStart()) reportedCheckoutStart.current = true;
  }, [hasCartItems, preference]);
  const needsShippingOptions =
    isCheckoutEnabled && hasCartItems && shippingOptions === null && !shippingOptionsFailed;

  const availableDeliveryModes = shippingOptions
    ? DELIVERY_MODES.filter((mode) => findShippingOption(mode.type, shippingOptions))
    : [];
  const availableDeliveryType = firstAvailableDeliveryType(shippingOptions);
  if (availableDeliveryType && deliveryType !== availableDeliveryType && !findShippingOption(deliveryType, shippingOptions)) {
    setDeliveryType(availableDeliveryType);
  }
  const selectedShippingOption = findShippingOption(deliveryType, shippingOptions);
  const effectiveShippingOptionId = selectedShippingOption?.id ?? "";
  const isDeliveryUnavailable = !effectiveShippingOptionId;

  const cartQuoteSelection = JSON.stringify(cartItems.map((item) => [item.variantId, item.quantity, item.lineTotal]));
  const [quoteInputs, setQuoteInputs] = useState(() => ({
    form, cartQuoteSelection, deliveryType, effectiveShippingOptionId, deliveryCity, cdekCityCode,
    selectedPvz, selectedStoreId, yandexDeliveryCity, yandexGeoId, selectedYandexPvz,
    confirmedQuote: null as DeliveryQuoteConfirmation | null,
  }));
  if (quoteInputs.form !== form || quoteInputs.cartQuoteSelection !== cartQuoteSelection ||
      quoteInputs.deliveryType !== deliveryType || quoteInputs.effectiveShippingOptionId !== effectiveShippingOptionId ||
      quoteInputs.deliveryCity !== deliveryCity || quoteInputs.cdekCityCode !== cdekCityCode ||
      quoteInputs.selectedPvz !== selectedPvz || quoteInputs.selectedStoreId !== selectedStoreId ||
      quoteInputs.yandexDeliveryCity !== yandexDeliveryCity ||
      quoteInputs.yandexGeoId !== yandexGeoId || quoteInputs.selectedYandexPvz !== selectedYandexPvz) {
    setQuoteInputs({
      form, cartQuoteSelection, deliveryType, effectiveShippingOptionId, deliveryCity, cdekCityCode,
      selectedPvz, selectedStoreId, yandexDeliveryCity, yandexGeoId, selectedYandexPvz,
      confirmedQuote: null,
    });
  }
  const confirmedDeliveryQuote = quoteInputs.confirmedQuote;

  // Reset dependent selections before committing a render with a different lookup context.
  const [yandexLookup, setYandexLookup] = useState(() => ({ yandexGeoId, deliveryType, shippingOptions }));
  if (yandexLookup.yandexGeoId !== yandexGeoId || yandexLookup.deliveryType !== deliveryType ||
      yandexLookup.shippingOptions !== shippingOptions) {
    setYandexLookup({ yandexGeoId, deliveryType, shippingOptions });
    setYandexPvzList([]);
    setLoadedYandexGeoId(null);
    setSelectedYandexPvz(null);
    setYandexPvzFailed(false);
    setIsLoadingYandexPvz(deliveryType === "yandex-pvz" && yandexGeoId !== null &&
      Boolean(findShippingOption(deliveryType, shippingOptions)));
  }
  const [cdekLookup, setCdekLookup] = useState(() => ({ cdekCityCode, deliveryType, shippingOptions }));
  if (cdekLookup.cdekCityCode !== cdekCityCode || cdekLookup.deliveryType !== deliveryType ||
      cdekLookup.shippingOptions !== shippingOptions) {
    setCdekLookup({ cdekCityCode, deliveryType, shippingOptions });
    setPvzFailed(false);
    setPvzList([]);
    setSelectedPvz(null);
    setIsLoadingPvz(deliveryType === "cdek-pvz" && cdekCityCode !== null &&
      Boolean(findShippingOption(deliveryType, shippingOptions)));
  }

  useEffect(() => {
    if (!needsShippingOptions) return;

    let isActive = true;
    getShippingOptions()
      .then((options) => {
        if (!isActive) return;
        setShippingOptions(options);
      })
      .catch((error: unknown) => {
        if (!isActive) return;
        console.error("[Checkout] Не удалось загрузить способы доставки.", error);
        setShippingOptionsFailed(true);
      });

    return () => {
      isActive = false;
    };
  }, [needsShippingOptions, getShippingOptions]);


  // Click outside to close city dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (cityWrapperRef.current && !cityWrapperRef.current.contains(event.target as Node)) {
        setShowCityDropdown(false);
      }
      if (yandexCityWrapperRef.current && !yandexCityWrapperRef.current.contains(event.target as Node)) {
        setShowYandexCityDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Only an explicitly selected city can load points. Discard responses from earlier cities.
  useEffect(() => {
    const requestId = ++yandexPvzRequestRef.current;
    let isActive = true;
    if (deliveryType !== "yandex-pvz" || !findShippingOption(deliveryType, shippingOptions) || yandexGeoId === null) {
      return;
    }
    fetchYandexDeliveryPoints({ geo_id: yandexGeoId })
      .then((points) => {
        if (!isActive || requestId !== yandexPvzRequestRef.current) return;
        setYandexPvzList(points);
        setLoadedYandexGeoId(yandexGeoId);
      })
      .catch((error: unknown) => {
        if (!isActive || requestId !== yandexPvzRequestRef.current) return;
        console.warn("Failed to fetch Yandex PVZ", error);
        setYandexPvzFailed(true);
      })
      .finally(() => {
        if (isActive && requestId === yandexPvzRequestRef.current) setIsLoadingYandexPvz(false);
      });
    return () => {
      isActive = false;
    };
  }, [yandexGeoId, deliveryType, shippingOptions]);

  // Fetch PVZ list when city or mode changes
  useEffect(() => {
    if (deliveryType !== "cdek-pvz" || cdekCityCode === null || !findShippingOption(deliveryType, shippingOptions)) {
      return;
    }
    let active = true;
    fetchCdekDeliveryPoints(cdekCityCode)
      .then((points) => {
        if (!active) return;
        setPvzList(points);
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.warn("Failed to fetch PVZ", error);
        setPvzFailed(true);
        setPvzList([]);
        setSelectedPvz(null);
      })
      .finally(() => {
        if (active) setIsLoadingPvz(false);
      });
    return () => {
      active = false;
    };
  }, [cdekCityCode, deliveryType, shippingOptions]);


  useEffect(() => {
    const resetSubmission = () => {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    };
    window.addEventListener("pageshow", resetSubmission);
    return () => window.removeEventListener("pageshow", resetSubmission);
  }, []);

  const invalidateOwnCourierAvailability = () => {
    ownCourierRequestRef.current += 1;
    setIsCheckingOwnCourier(false);
    setShippingOptions((options) => options?.filter((option) => option.type?.code !== "own-courier-mkad") ?? null);
    setOwnCourierMessage("");
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    if (name === "city" || name === "address" || name === "zip" || name === "apartment") {
      invalidateOwnCourierAvailability();
    }
    // Clear the error as soon as the user starts correcting the field
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: "" }));
    }
  };

  const handleCityChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setDeliveryCity(value);
    setForm((prev) => ({ ...prev, city: value }));
    invalidateOwnCourierAvailability();
    setCdekCityCode(null);
    setCitySuggestions([]);
    setPvzList([]);
    setSelectedPvz(null);
    if (errors.city) {
      setErrors((prev) => ({ ...prev, city: "" }));
    }

    if (citySearchTimeout.current) {
      clearTimeout(citySearchTimeout.current);
    }

    if (value.trim().length >= 2) {
      citySearchTimeout.current = setTimeout(async () => {
        try {
          const results = await searchCdekCities(value);
          setCitySuggestions(results);
          setShowCityDropdown(results.length > 0);
        } catch {
          setCitySuggestions([]);
        }
      }, 250);
    } else {
      setShowCityDropdown(false);
    }
  };

  const checkOwnCourier = async () => {
    const addressErrors: FormErrors = {};
    if (!form.city.trim()) addressErrors.city = "Введите город доставки";
    if (!form.address.trim()) addressErrors.address = "Введите улицу и дом";
    if (!/^\d{6}$/.test(form.zip)) addressErrors.zip = "Введите индекс из 6 цифр";
    if (Object.keys(addressErrors).length > 0) {
      setErrors((previous) => ({ ...previous, ...addressErrors }));
      return;
    }

    const requestId = ++ownCourierRequestRef.current;
    setIsCheckingOwnCourier(true);
    setOwnCourierMessage("");
    try {
      const options = await checkOwnCourierAvailability({
        city: form.city.trim(), address: form.address.trim(), apartment: form.apartment.trim(), zip: form.zip.trim(),
      });
      if (requestId !== ownCourierRequestRef.current) return;
      setShippingOptions(options);
      if (!findShippingOption("own-courier-mkad", options)) {
        setOwnCourierMessage("Курьерская доставка по этому адресу недоступна.");
      }
    } catch {
      if (requestId === ownCourierRequestRef.current) {
        setOwnCourierMessage("Не удалось проверить доставку курьером. Проверьте адрес и попробуйте ещё раз.");
      }
    } finally {
      if (requestId === ownCourierRequestRef.current) setIsCheckingOwnCourier(false);
    }
  };

  const handleSelectCity = (city: CdekCity) => {
    setDeliveryCity(city.city);
    setCdekCityCode(city.code);
    setForm((prev) => ({ ...prev, city: city.city }));
    invalidateOwnCourierAvailability();
    setShowCityDropdown(false);
    setSelectedPvz(null);
    setErrors((prev) => ({ ...prev, city: "" }));
  };

  const handleYandexCityChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    ++yandexCitySearchRequestRef.current;
    ++yandexPvzRequestRef.current;
    setSelectedYandexCity(null);
    setYandexDeliveryCity(value);
    setYandexGeoId(null);
    setYandexCitySuggestions([]);
    setShowYandexCityDropdown(false);
    setYandexCitySearchFailed(false);
    setYandexPvzList([]);
    setLoadedYandexGeoId(null);
    setSelectedYandexPvz(null);
    setYandexPvzFailed(false);
    setIsLoadingYandexPvz(false);
    setErrors((prev) => ({ ...prev, yandexCity: "", yandexPvz: "" }));

    clearTimeout(yandexCitySearchTimeout.current ?? undefined);
    if (value.trim().length >= 2) {
      const requestId = yandexCitySearchRequestRef.current;
      yandexCitySearchTimeout.current = setTimeout(async () => {
        try {
          const results = await searchYandexCities(value);
          if (requestId !== yandexCitySearchRequestRef.current) return;
          setYandexCitySuggestions(results);
          setShowYandexCityDropdown(results.length > 0);
        } catch {
          if (requestId !== yandexCitySearchRequestRef.current) return;
          setYandexCitySuggestions([]);
          setYandexCitySearchFailed(true);
        }
      }, 250);
    }
  };

  const handleSelectYandexCity = (city: YandexCity) => {
    ++yandexCitySearchRequestRef.current;
    ++yandexPvzRequestRef.current;
    setSelectedYandexCity(city);
    clearTimeout(yandexCitySearchTimeout.current ?? undefined);
    setYandexDeliveryCity(city.city);
    setYandexGeoId(city.geo_id);
    setYandexCitySuggestions([]);
    setShowYandexCityDropdown(false);
    setYandexCitySearchFailed(false);
    setYandexPvzList([]);
    setLoadedYandexGeoId(null);
    setSelectedYandexPvz(null);
    setErrors((prev) => ({ ...prev, yandexCity: "", yandexPvz: "" }));
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    const error = validateField(name as keyof FormFields, value);
    setErrors((prev) => ({ ...prev, [name]: error }));
  };


  const validYandexPvz = deliveryType === "yandex-pvz" &&
    selectedYandexCity?.geo_id === yandexGeoId &&
    selectedYandexCity?.city === yandexDeliveryCity &&
    yandexGeoId !== null && loadedYandexGeoId === yandexGeoId &&
    !isLoadingYandexPvz && !yandexPvzFailed &&
    selectedYandexPvz && yandexPvzList.includes(selectedYandexPvz)
    ? selectedYandexPvz : null;
  const quotedYandexPrice = yandexQuote?.stationId === validYandexPvz?.id &&
    yandexQuote?.geoId === yandexGeoId && yandexQuote?.items === cartItems
    ? yandexQuote.amount : null;
  const yandexQuoteFailed = yandexQuoteError?.stationId === validYandexPvz?.id &&
    yandexQuoteError?.geoId === yandexGeoId && yandexQuoteError?.items === cartItems;
  const deliveryPrice = deliveryType === "yandex-pvz"
    ? quotedYandexPrice === null ? "Стоимость уточняется" : formatPrice(quotedYandexPrice)
    : deliveryType === "pickup-store"
      ? cartShippingTotal === 0 ? "Бесплатно" : "Стоимость уточняется"
      : confirmedDeliveryQuote?.shippingOptionId === effectiveShippingOptionId
        ? formatPrice(confirmedDeliveryQuote.price)
        : "Стоимость уточняется";

  useEffect(() => {
    let active = true;
    const stationId = validYandexPvz?.id;
    if (stationId && yandexGeoId !== null && effectiveShippingOptionId && hasCartItems) {
      getYandexDeliveryQuote(stationId, yandexGeoId)
        .then((amount) => {
          if (active) {
            setYandexQuote({ stationId, geoId: yandexGeoId, items: cartItems, amount });
            setYandexQuoteError(null);
          }
        })
        .catch(() => {
          if (active) setYandexQuoteError({ stationId, geoId: yandexGeoId, items: cartItems });
        });
    }
    return () => { active = false; };
  }, [validYandexPvz?.id, yandexGeoId, cartItems, effectiveShippingOptionId, hasCartItems, getYandexDeliveryQuote]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;

    // Run full validation
    const newErrors = validateForm(
      form,
      deliveryType,
      selectedPvz,
      selectedStoreId,
      deliveryCity,
      cdekCityCode,
      validYandexPvz,
      yandexDeliveryCity,
      yandexGeoId,
    );

    if (!effectiveShippingOptionId) {
      newErrors.shippingOption = "Этот способ доставки сейчас недоступен. Выберите доступный вариант.";
    }
    if (deliveryType === "yandex-pvz" && validYandexPvz && quotedYandexPrice === null) {
      newErrors.yandexQuote = "Не удалось рассчитать доставку Яндекс Маркет. Выберите пункт ещё раз.";
    }
    if (!hasConsented || !readPrivacy) {
      newErrors.consent = "Примите оферту и подтвердите ознакомление с политикой обработки данных";
    }
    if (Object.values(newErrors).some(Boolean)) {
      setErrors(newErrors);
      return;
    }

    // Build the normalised form data to pass downstream
    const normalizedPhone = normalizePhone(form.phone) ?? form.phone;

    let finalCity = deliveryCity.trim() || form.city.trim();
    let finalAddress = form.address.trim();
    let finalZip = form.zip.trim();
    let cdekPvzCode: string | undefined;
    let cdekPvzAddress: string | undefined;
    let pickupStoreId: string | undefined;
    let pickupStoreName: string | undefined;
    let yandexPvzId: string | undefined;
    let yandexPvzName: string | undefined;
    let yandexPvzAddress: string | undefined;

    if (deliveryType === "yandex-pvz") {
      finalCity = yandexDeliveryCity.trim();
      finalAddress = validYandexPvz!.location.address;
      finalZip = "";
      yandexPvzId = validYandexPvz!.id;
      yandexPvzName = validYandexPvz!.name;
      yandexPvzAddress = validYandexPvz!.location.address;
    } else if (deliveryType === "cdek-pvz") {
      finalCity = deliveryCity.trim() || "Москва";
      finalAddress = selectedPvz ? selectedPvz.location.address : form.address.trim();
      finalZip = "";
      cdekPvzCode = selectedPvz?.code;
      cdekPvzAddress = selectedPvz ? `${selectedPvz.name}, ${selectedPvz.location.address}` : undefined;
    } else if (deliveryType === "cdek-courier") {
      finalCity = deliveryCity.trim();
      finalAddress = form.address.trim();
      finalZip = form.zip.trim();
    } else if (deliveryType === "own-courier-mkad") {
      finalCity = form.city.trim();
      finalAddress = form.address.trim();
      finalZip = form.zip.trim();
    } else if (deliveryType === "pickup-store") {
      const store = MARIO_MIKKE_PICKUP_STORES.find((candidate) => candidate.id === selectedStoreId);
      if (!store) {
        setErrors({ ...newErrors, pickupStore: "Выберите магазин для самовывоза" });
        return;
      }
      finalCity = "Москва";
      finalAddress = `${store.name}, ${store.address}`;
      finalZip = "";
      pickupStoreId = store.id;
      pickupStoreName = store.name;
    }

    const checkoutDetails = {
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      email: form.email.trim(),
      phone: normalizedPhone,
      city: finalCity,
      address: finalAddress,
      apartment: (deliveryType === "cdek-courier" || deliveryType === "own-courier-mkad") ? form.apartment.trim() : "",
      zip: finalZip,
      shippingOptionId: effectiveShippingOptionId,
      comment: form.comment,
      deliveryType,
      cdekPvzCode,
      cdekPvzAddress,
      ...(
        (deliveryType === "cdek-pvz" || deliveryType === "cdek-courier") && cdekCityCode !== null
          ? { cdekCityCode }
          : {}
      ),
      pickupStoreId,
      pickupStoreName,
      yandexPvzId,
      yandexPvzName,
      yandexPvzAddress,
      ...(
        deliveryType === "yandex-pvz" && yandexGeoId !== null
          ? { yandexGeoId }
          : {}
      ),
    };
    const quoteSelection = JSON.stringify({
      checkoutDetails,
      items: cartItems.map((item) => [item.variantId, item.quantity, item.lineTotal]),
    });
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setSubmitMessage("");
    let redirectStarted = false;
    try {
      const { shippingTotal, total } = await prepareCheckout(checkoutDetails);
      if (deliveryType === "yandex-pvz" && (shippingTotal === null ||
          Math.round(shippingTotal * 100) !== Math.round(quotedYandexPrice! * 100))) {
        setYandexQuote(null);
        setYandexQuoteError({ stationId: validYandexPvz!.id, geoId: yandexGeoId!, items: cartItems });
        throw new CheckoutError("Стоимость доставки изменилась. Выберите пункт выдачи ещё раз.");
      }
      if (shippingTotal === null || !Number.isFinite(shippingTotal) || shippingTotal < 0 ||
          total === null || !Number.isFinite(total) || total <= 0 || total < shippingTotal) {
        throw new CheckoutError("Не удалось подтвердить итоговую стоимость заказа. Попробуйте ещё раз.");
      }
      if (deliveryType === "pickup-store" && shippingTotal !== 0) {
        throw new CheckoutError("Не удалось подтвердить бесплатный самовывоз. Выберите магазин ещё раз.");
      }
      const currentQuote = { shippingOptionId: effectiveShippingOptionId, selection: quoteSelection, price: shippingTotal, total };
      const shownQuote = confirmedDeliveryQuote ?? (
        deliveryType === "pickup-store" && cartShippingTotal === 0 && cartTotal !== null
          ? { ...currentQuote, price: 0, total: cartTotal }
          : null
      );
      if (mustReviewDeliveryQuote(shownQuote, currentQuote)) {
        setQuoteInputs((latest) => latest === quoteInputs ? { ...latest, confirmedQuote: currentQuote } : latest);
        setSubmitMessage("Итог заказа обновлён. Проверьте сумму и подтвердите оплату ещё раз.");
        return;
      }
      const result = await completeCheckout(total, { offer: hasConsented, privacy: readPrivacy, publication });
      if (result.type === "redirect") {
        rememberPaymentReturnContext({
          cartId: result.cartId,
          returnToken: result.returnToken,
          cartAccessToken: result.cartAccessToken,
          paymentConfirmed: false,
        });
        window.location.assign(result.paymentUrl);
        redirectStarted = true;
        return;
      }
      setOrderId(result.displayId ? String(result.displayId) : result.id);
    } catch (error) {
      setSubmitMessage(error instanceof CheckoutError ? error.message
        : "Не удалось завершить оформление. Если деньги списаны, не платите повторно и свяжитесь с магазином.");
    } finally {
      if (!redirectStarted) {
        isSubmittingRef.current = false;
        setIsSubmitting(false);
      }
    }
  };

  // Пока платёжный провайдер не подключён, форму заказа показывать нельзя:
  // встроенный провайдер Medusa авторизует любой платёж, поэтому заказ
  // создался бы без оплаты, зарезервировал остаток и остался бы без чека.
  if (!isCheckoutEnabled) {
    return (
      <div className={styles.empty}>
        <h2 className={styles.emptyTitle}>Оформление заказа временно недоступно</h2>
        <p className={styles.emptyText}>
          Мы заканчиваем подключение онлайн-оплаты. Товары останутся в корзине -
          оформить заказ можно будет сразу после запуска приёма платежей.
        </p>
        <Link href="/cart" className={styles.emptyLink}>Вернуться в корзину</Link>
      </div>
    );
  }

  if (orderId) {
    return (
      <div className={`${styles.empty} ${styles.emptySubmitted}`}>
        <h2 className={styles.emptyTitle}>Заказ оформлен</h2>
        <p className={styles.emptyText}>
          Номер заказа: №{orderId}. Мы отправили подтверждение на {form.email} и
          свяжемся с вами по указанному телефону.
        </p>
        <Link href="/" className={styles.emptyLink}>Вернуться на главную</Link>
      </div>
    );
  }

  if (cartItems.length === 0) {
    return (
      <div className={styles.empty}>
        <h2 className={styles.emptyTitle}>Корзина пуста</h2>
        <p className={styles.emptyText}>
          Добавьте товары из каталога, чтобы оформить заказ.
        </p>
        <Link href="/catalog" className={styles.emptyLink}>Перейти в каталог</Link>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <fieldset className={`${styles.layout} ${styles.checkoutLock}`} disabled={isSubmitting} aria-busy={isSubmitting}>
        {/* ── LEFT COLUMN ── */}
        <div>
          {/* Order Items */}
          <p className={styles.sectionTitle}>Ваш заказ ({cartItems.length})</p>
          <div className={styles.orderList}>
            {cartItems.map((item, i) => (
              <div key={i} className={styles.orderItem}>
                {/* Thumbnail */}
                <div className={styles.orderItemImage}>
                  <ProductPhoto
                    src={productImageSrc(item.product.images)}
                    alt={item.product.name}
                    fill
                    sizes="90px"
                    className={styles.orderItemImg}
                  />
                </div>

                {/* Info */}
                <div className={styles.orderItemInfo}>
                  <span className={styles.orderItemName}>{item.product.name}</span>
                  <div className={styles.orderItemMeta}>
                    <span>
                      <span
                        className={styles.orderItemColorDot}
                        style={{ backgroundColor: item.selectedColor.hex }}
                      />
                      {item.selectedColor.name}
                    </span>
                    <span>Размер: {item.selectedSize}</span>
                  </div>
                  {/* Qty controls */}
                  <div className={styles.orderItemQty}>
                    <button
                      className={styles.qtyBtn}
                      onClick={() =>
                        item.quantity > 1
                          ? updateQuantity(item.product.id, item.selectedSize, item.selectedColor.hex, item.quantity - 1)
                          : removeFromCart(item.product.id, item.selectedSize, item.selectedColor.hex)
                      }
                    >
                      −
                    </button>
                    <span className={styles.qtyNum}>{item.quantity}</span>
                    <button
                      className={styles.qtyBtn}
                      onClick={() =>
                        updateQuantity(item.product.id, item.selectedSize, item.selectedColor.hex, item.quantity + 1)
                      }
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* Price */}
                <span className={styles.orderItemPrice}>
                  {formatPrice(item.lineTotal ?? item.product.price * item.quantity)}
                </span>
              </div>
            ))}
          </div>

          {/* ── Recommendations ── */}
          {recommendations.length > 0 && (
            <div className={styles.recommendSection}>
              <p className={styles.sectionTitle}>Дополните заказ</p>
              <div className={styles.recommendGrid}>
              {recommendations.map((product) => {
                  const sizes = selectableSizes(product);
                  const selectedSize = recommendationSizes[product.id] ??
                    (sizes.includes(DEFAULT_RECOMMENDATION_SIZE) ? DEFAULT_RECOMMENDATION_SIZE : sizes[0]);
                  const addableVariant = findAddableVariant(product, { size: selectedSize });

                  return (
                  <div key={product.id} className={styles.recommendCard}>
                    <Link href={`/product/${product.id}`}>
                      <div className={styles.recommendImage}>
                        <ProductPhoto
                          src={productImageSrc(product.images)}
                          alt={product.name}
                          fill
                          sizes="200px"
                          className={styles.recommendImg}
                        />
                      </div>
                    </Link>
                    <span className={styles.recommendName}>{product.name}</span>
                    <span className={styles.recommendPrice}>{formatPrice(product.price)}</span>
                    <div className={styles.recommendSizes} aria-label={`Размер для ${product.name}`}>
                      {sizes.map((size) => (
                        <button
                          key={size}
                          type="button"
                          className={`${styles.recommendSize} ${
                            selectedSize === size ? styles.recommendSizeActive : ""
                          }`}
                          onClick={() =>
                            setRecommendationSizes((previous) => ({
                              ...previous,
                              [product.id]: size,
                            }))
                          }
                          aria-pressed={selectedSize === size}
                        >
                          {size}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className={styles.addBtn}
                      onClick={() => {
                        if (!addableVariant) return;
                        addToCart({
                          product,
                          selectedSize,
                          selectedColor: product.colors[0],
                          variantId: addableVariant.variantId,
                          quantity: 1,
                        });
                      }}
                      disabled={!addableVariant}
                    >
                      Добавить
                    </button>
                  </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* ── RIGHT COLUMN ── */}
        <div className={styles.rightCol}>
          {/* Summary box */}
          <div className={styles.summaryBox}>
            <p className={styles.sectionTitle}>Итог</p>
            {cartItems.map((item, i) => (
              <div key={i} className={styles.summaryRow}>
                <span>{item.product.name} × {item.quantity}</span>
                <span>{formatPrice(item.lineTotal ?? item.product.price * item.quantity)}</span>
              </div>
            ))}
            <div className={styles.summaryRow}>
              <span>Доставка</span>
              <span>{deliveryPrice}</span>
            </div>
            <div className={styles.summaryTotal}>
              <span>Итого</span>
              <span>{deliveryType === "yandex-pvz"
                ? quotedYandexPrice === null || cartShippingTotal !== quotedYandexPrice
                  ? "Стоимость уточняется" : formatPriceOrUnknown(cartTotal)
                : deliveryType === "pickup-store"
                  ? cartShippingTotal === 0 ? formatPriceOrUnknown(cartTotal) : "Стоимость уточняется"
                  : confirmedDeliveryQuote?.shippingOptionId === effectiveShippingOptionId
                    ? formatPrice(confirmedDeliveryQuote.total) : "Стоимость уточняется"}</span>
            </div>
          </div>

          {/* Form */}
          <form className={styles.formSection} onSubmit={handleSubmit} noValidate>
            <p className={styles.sectionTitle}>Данные получателя</p>

            <div className={styles.formRow}>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Имя *</label>
                <input
                  name="firstName"
                  required
                  maxLength={100}
                  className={`${styles.formInput}${errors.firstName ? ` ${styles.formInputError}` : ""}`}
                  placeholder="Анна"
                  value={form.firstName}
                  onChange={handleChange}
                  onBlur={handleBlur}
                />
                {errors.firstName && <span className={styles.fieldError}>{errors.firstName}</span>}
              </div>
              <div className={styles.formGroup}>
                <label className={styles.formLabel}>Фамилия *</label>
                <input
                  name="lastName"
                  required
                  maxLength={100}
                  className={`${styles.formInput}${errors.lastName ? ` ${styles.formInputError}` : ""}`}
                  placeholder="Иванова"
                  value={form.lastName}
                  onChange={handleChange}
                  onBlur={handleBlur}
                />
                {errors.lastName && <span className={styles.fieldError}>{errors.lastName}</span>}
              </div>
            </div>

            <div className={styles.formGroup}>
              <label className={styles.formLabel}>Email *</label>
              <input
                name="email"
                type="email"
                required
                className={`${styles.formInput}${errors.email ? ` ${styles.formInputError}` : ""}`}
                placeholder="anna@example.com"
                value={form.email}
                onChange={handleChange}
                onBlur={handleBlur}
              />
              {errors.email && <span className={styles.fieldError}>{errors.email}</span>}
            </div>

            <div className={styles.formGroup}>
              <label className={styles.formLabel}>Телефон *</label>
              <input
                name="phone"
                type="tel"
                inputMode="tel"
                required
                className={`${styles.formInput}${errors.phone ? ` ${styles.formInputError}` : ""}`}
                placeholder="+7 (999) 000-00-00"
                value={form.phone}
                onChange={handleChange}
                onBlur={handleBlur}
              />
              {errors.phone && <span className={styles.fieldError}>{errors.phone}</span>}
            </div>

            <p className={`${styles.sectionTitle} ${styles.sectionTitleSpaced}`}>Способ доставки</p>

            {shippingOptionsFailed ? (
              <p className={styles.fieldError} role="alert" style={{ marginBottom: 12 }}>
                Не удалось загрузить способы доставки.{" "}
                <button className={styles.retryShipping} type="button" onClick={() => setShippingOptionsFailed(false)}>Попробовать ещё раз</button>
              </p>
            ) : shippingOptions === null ? (
              <p className={styles.deliverySub} role="status">Загружаем доступные способы доставки…</p>
            ) : availableDeliveryModes.length === 0 ? (
              <p className={styles.fieldError} role="alert">
                Для этой корзины сейчас нет доступных способов доставки.{" "}
                <Link className={styles.retryShipping} href="/info/contacts">Связаться с магазином</Link>
              </p>
            ) : (
              <div className={styles.deliveryTabs} role="tablist" aria-label="Способ доставки" aria-orientation="vertical">
                {availableDeliveryModes.map((mode) => (
                  <button
                    key={mode.type}
                    type="button"
                    role="tab"
                    aria-selected={deliveryType === mode.type}
                    className={`${styles.deliveryTab} ${deliveryType === mode.type ? styles.deliveryTabActive : ""}`}
                    onClick={() => {
                      setDeliveryType(mode.type);
                      if (mode.type !== "yandex-pvz") {
                        ++yandexPvzRequestRef.current;
                        setSelectedYandexPvz(null);
                      }
                      setErrors((prev) => ({
                        ...prev,
                        pvz: "",
                        yandexPvz: "",
                        yandexCity: "",
                        address: "",
                        zip: "",
                      }));
                    }}
                  >
                    <span>{mode.label}</span>
                    <span className={styles.deliveryTabSub}>{mode.subtitle}</span>
                  </button>
                ))}
              </div>
            )}

            {shippingOptions !== null && !findShippingOption("own-courier-mkad", shippingOptions) && (
              <div className={styles.deliveryEstimateBanner}>
                <div className={styles.deliveryEstimateInfo}>
                  <span className={styles.deliveryEstimateTimeline}>Курьер по Москве</span>
                  <span className={styles.deliveryEstimateSub}>Укажите адрес, чтобы проверить доступность внутри МКАД.</span>
                </div>
                <div>
                  <div className={styles.formRow}>
                    <input name="city" className={styles.formInput} placeholder="Город" value={form.city} onChange={handleChange} />
                    <input name="zip" className={styles.formInput} placeholder="Индекс" value={form.zip} onChange={handleChange} />
                  </div>
                  <input name="address" className={styles.formInput} placeholder="Улица, дом" value={form.address} onChange={handleChange} />
                  <button type="button" className={styles.changePvzBtn} onClick={checkOwnCourier} disabled={isCheckingOwnCourier}>
                    {isCheckingOwnCourier ? "Проверяем..." : "Проверить доставку курьером"}
                  </button>
                  {ownCourierMessage && <span className={styles.fieldError} role="alert">{ownCourierMessage}</span>}
                </div>
              </div>
            )}

            {selectedShippingOption && (
              <div className={styles.deliveryEstimateBanner}>
                <div className={styles.deliveryEstimateInfo}>
                  <span className={styles.deliveryEstimateTimeline}>
                    {deliveryType === "pickup-store"
                      ? "Сборка заказа — 1–2 рабочих дня"
                      : "Срок доставки уточняется"}
                  </span>
                  <span className={styles.deliveryEstimateSub}>
                    {deliveryType === "pickup-store"
                      ? "О готовности сообщим по телефону. Хранение — 7 дней."
                      : "Срок доставки будет подтверждён после оформления"}
                  </span>
                </div>
                <span className={styles.deliveryEstimatePrice}>
                  {deliveryPrice}
                </span>
              </div>
            )}

            {/* ── Mode 0: Yandex Market PVZ ── */}
            {deliveryType === "yandex-pvz" && selectedShippingOption && (
              <div>
                {/* City with Autocomplete */}
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Город получения *</label>
                  <div className={styles.cityWrapper} ref={yandexCityWrapperRef}>
                    <input
                      name="yandexCity"
                      required
                      autoComplete="off"
                      className={`${styles.formInput}${errors.yandexCity ? ` ${styles.formInputError}` : ""}`}
                      placeholder="Начните вводить город (напр. Москва, Казань, Санкт-Петербург)"
                      value={yandexDeliveryCity}
                      onChange={handleYandexCityChange}
                      onFocus={() => {
                        if (yandexCitySuggestions.length > 0) setShowYandexCityDropdown(true);
                      }}
                    />
                    {showYandexCityDropdown && yandexCitySuggestions.length > 0 && (
                      <div className={styles.cityDropdown}>
                        {yandexCitySuggestions.map((c) => (
                          <div
                            key={c.geo_id}
                            role="button"
                            tabIndex={0}
                            className={styles.cityOption}
                            onClick={() => handleSelectYandexCity(c)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                handleSelectYandexCity(c);
                              }
                            }}
                          >
                            <span>{c.city}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  {yandexCitySearchFailed && (
                    <span className={styles.fieldError} role="alert">
                      Не удалось загрузить города Яндекс Маркет. Попробуйте ещё раз.
                    </span>
                  )}
                  {errors.yandexCity && <span className={styles.fieldError}>{errors.yandexCity}</span>}
                </div>

                {isLoadingYandexPvz ? (
                  <p className={styles.pvzEmpty} role="status">Загружаем пункты выдачи Яндекс Маркет…</p>
                ) : yandexPvzFailed ? (
                  <p className={styles.pvzEmpty} role="alert">
                    Не удалось загрузить пункты выдачи Яндекс Маркет. Попробуйте выбрать город ещё раз.
                  </p>
                ) : yandexGeoId !== null && loadedYandexGeoId === yandexGeoId && (
                  yandexPvzList.length === 0 ? (
                    <p className={styles.pvzEmpty}>В этом городе нет доступных пунктов выдачи Яндекс Маркет.</p>
                  ) : (
                    <PickupPicker
                      key={yandexGeoId}
                      carrier="Яндекс Маркет"
                      points={yandexPvzList}
                      selected={validYandexPvz}
                      onSelect={(point) => {
                        setSelectedYandexPvz(point);
                        setErrors((prev) => ({ ...prev, yandexPvz: "", yandexQuote: "" }));
                      }}
                    />
                  )
                )}
                {errors.yandexPvz && <span className={styles.fieldError}>{errors.yandexPvz}</span>}
                {validYandexPvz && quotedYandexPrice === null && (yandexQuoteFailed || errors.yandexQuote) && (
                  <span className={styles.fieldError} role="alert">
                    {errors.yandexQuote || "Не удалось рассчитать доставку Яндекс Маркет. Выберите пункт ещё раз."}
                  </span>
                )}
              </div>
            )}

            {/* ── Mode 1: CDEK PVZ ── */}
            {deliveryType === "cdek-pvz" && (
              <div>
                {/* City with Autocomplete */}
                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Город получения *</label>
                  <div className={styles.cityWrapper} ref={cityWrapperRef}>
                    <input
                      name="city"
                      required
                      autoComplete="off"
                      className={`${styles.formInput}${errors.city ? ` ${styles.formInputError}` : ""}`}
                      placeholder="Начните вводить город (напр. Москва, Санкт-Петербург)"
                      value={deliveryCity}
                      onChange={handleCityChange}
                      onFocus={() => {
                        if (citySuggestions.length > 0) setShowCityDropdown(true);
                      }}
                    />
                    {showCityDropdown && citySuggestions.length > 0 && (
                      <div className={styles.cityDropdown}>
                        {citySuggestions.map((city) => (
                          <div
                            key={city.code}
                            className={styles.cityOption}
                            onClick={() => handleSelectCity(city)}
                          >
                            <span>{city.city}</span>
                            {city.region && <span className={styles.cityOptionRegion}>{city.region}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  {errors.city && <span className={styles.fieldError}>{errors.city}</span>}
                </div>

                {isLoadingPvz ? (
                  <p className={styles.pvzEmpty} role="status">Загружаем пункты выдачи СДЭК…</p>
                ) : pvzFailed ? (
                  <p className={styles.pvzEmpty} role="alert">
                    Не удалось загрузить пункты выдачи СДЭК. Попробуйте выбрать город ещё раз.
                  </p>
                ) : cdekCityCode !== null && (
                  pvzList.length === 0 ? (
                    <p className={styles.pvzEmpty}>В этом городе нет доступных пунктов СДЭК. Выберите курьерскую доставку.</p>
                  ) : (
                    <PickupPicker
                      key={cdekCityCode}
                      carrier="СДЭК"
                      points={pvzList}
                      selected={selectedPvz}
                      onSelect={(point) => {
                        setSelectedPvz(point);
                        setErrors((prev) => ({ ...prev, pvz: "" }));
                      }}
                    />
                  )
                )}
                {errors.pvz && <span className={styles.fieldError}>{errors.pvz}</span>}
              </div>
            )}

            {/* ── Mode 2: CDEK Courier ── */}
            {deliveryType === "cdek-courier" && (
              <div>
                <div className={styles.formRow}>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Город *</label>
                    <div className={styles.cityWrapper} ref={cityWrapperRef}>
                      <input
                        name="city"
                        required
                        autoComplete="off"
                        className={`${styles.formInput}${errors.city ? ` ${styles.formInputError}` : ""}`}
                        placeholder="Москва"
                        value={deliveryCity}
                        onChange={handleCityChange}
                        onFocus={() => {
                          if (citySuggestions.length > 0) setShowCityDropdown(true);
                        }}
                      />
                      {showCityDropdown && citySuggestions.length > 0 && (
                        <div className={styles.cityDropdown}>
                          {citySuggestions.map((city) => (
                            <div
                              key={city.code}
                              className={styles.cityOption}
                              onClick={() => handleSelectCity(city)}
                            >
                              <span>{city.city}</span>
                              {city.region && <span className={styles.cityOptionRegion}>{city.region}</span>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    {errors.city && <span className={styles.fieldError}>{errors.city}</span>}
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Индекс *</label>
                    <input
                      name="zip"
                      required
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      className={`${styles.formInput}${errors.zip ? ` ${styles.formInputError}` : ""}`}
                      placeholder="123456"
                      value={form.zip}
                      onChange={handleChange}
                      onBlur={handleBlur}
                    />
                    {errors.zip && <span className={styles.fieldError}>{errors.zip}</span>}
                  </div>
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Улица, дом, корпус *</label>
                  <input
                    name="address"
                    required
                    className={`${styles.formInput}${errors.address ? ` ${styles.formInputError}` : ""}`}
                    placeholder="ул. Тверская, д. 1"
                    value={form.address}
                    onChange={handleChange}
                    onBlur={handleBlur}
                  />
                  {errors.address && <span className={styles.fieldError}>{errors.address}</span>}
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Квартира / офис</label>
                  <input
                    name="apartment"
                    className={styles.formInput}
                    placeholder="кв. 42"
                    value={form.apartment}
                    onChange={handleChange}
                  />
                </div>
              </div>
            )}

            {deliveryType === "own-courier-mkad" && (
              <div>
                <div className={styles.formRow}>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Город *</label>
                    <input
                      name="city"
                      required
                      className={`${styles.formInput}${errors.city ? ` ${styles.formInputError}` : ""}`}
                      placeholder="Москва"
                      value={form.city}
                      onChange={handleChange}
                      onBlur={handleBlur}
                    />
                    {errors.city && <span className={styles.fieldError}>{errors.city}</span>}
                  </div>
                  <div className={styles.formGroup}>
                    <label className={styles.formLabel}>Индекс *</label>
                    <input
                      name="zip"
                      required
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      className={`${styles.formInput}${errors.zip ? ` ${styles.formInputError}` : ""}`}
                      placeholder="123456"
                      value={form.zip}
                      onChange={handleChange}
                      onBlur={handleBlur}
                    />
                    {errors.zip && <span className={styles.fieldError}>{errors.zip}</span>}
                  </div>
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Улица, дом, корпус *</label>
                  <input
                    name="address"
                    required
                    className={`${styles.formInput}${errors.address ? ` ${styles.formInputError}` : ""}`}
                    placeholder="ул. Тверская, д. 1"
                    value={form.address}
                    onChange={handleChange}
                    onBlur={handleBlur}
                  />
                  {errors.address && <span className={styles.fieldError}>{errors.address}</span>}
                </div>

                <div className={styles.formGroup}>
                  <label className={styles.formLabel}>Квартира / офис</label>
                  <input
                    name="apartment"
                    className={styles.formInput}
                    placeholder="кв. 42"
                    value={form.apartment}
                    onChange={handleChange}
                  />
                </div>
              </div>
            )}


            {/* ── Mode: Retail Store Pickup ── */}
            {deliveryType === "pickup-store" && (
              <div>
                <p className={styles.deliverySub} style={{ marginBottom: 12 }}>
                  Выберите фирменный магазин Mario Mikke в Москве для бесплатной примерки и получения:
                </p>
                <div className={styles.pickupStoresGrid}>
                  {MARIO_MIKKE_PICKUP_STORES.map((store) => {
                    const isSelected = selectedStoreId === store.id;
                    return (
                      <div
                        key={store.id}
                        className={`${styles.pickupStoreCard} ${
                          isSelected ? styles.pickupStoreCardActive : ""
                        }`}
                        onClick={() => {
                          setSelectedStoreId(store.id);
                          setErrors((prev) => ({ ...prev, pickupStore: "" }));
                        }}
                      >
                        <div className={styles.pickupStoreTitle}>
                          <span>{store.name}</span>
                          <input
                            type="radio"
                            name="pickupStore"
                            checked={isSelected}
                            onChange={() => setSelectedStoreId(store.id)}
                            style={{ accentColor: "var(--text-primary)" }}
                          />
                        </div>
                        <div className={styles.pickupStoreAddress}>{store.address}</div>
                        <div className={styles.pickupStoreMeta}>
                          <span className={styles.pvzMetro}>
                            <span className={styles.metroDot} />
                            {store.metro}
                          </span>
                          <span>{store.workHours}</span>
                          <span>{store.phone}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {errors.pickupStore && <span className={styles.fieldError}>{errors.pickupStore}</span>}
              </div>
            )}

            {medusaPaymentProviderId === TBANK_PAYMENT_PROVIDER_ID && <PaymentMethods />}

            <div className={styles.formGroup}>
              <label className={styles.formLabel}>Комментарий к заказу</label>
              <textarea
                name="comment"
                className={styles.formInput}
                placeholder="Пожелания по упаковке, время доставки..."
                rows={3}
                value={form.comment}
                onChange={handleChange}
              />
            </div>

            {/* Ознакомление с политикой не разрешает рекламные рассылки. */}
            <label className={styles.consent}>
              <input
                type="checkbox"
                checked={hasConsented}
                onChange={(event) => {
                  setHasConsented(event.target.checked);
                  if (event.target.checked && readPrivacy) setErrors((prev) => ({ ...prev, consent: "" }));
                }}
              />
              <span>
                Принимаю условия{" "}
                <Link href="/info/offer" target="_blank">
                  публичной оферты
                </Link>{" "}
              </span>
            </label>
            <label className={styles.consent}>
              <input type="checkbox" checked={readPrivacy} onChange={(event) => {
                setReadPrivacy(event.target.checked);
                if (event.target.checked && hasConsented) setErrors((prev) => ({ ...prev, consent: "" }));
              }} />
              <span>
                Ознакомлен(а) с{" "}
                <Link href="/info/privacy" target="_blank">
                  политикой обработки персональных данных
                </Link>
                .
              </span>
            </label>
            {errors.consent && <span className={styles.fieldError}>{errors.consent}</span>}

            <button type="submit" className={styles.submitBtn} disabled={isSubmitting || isDeliveryUnavailable}>
              {isSubmitting ? "Оформляем..." :
                confirmedDeliveryQuote?.shippingOptionId === effectiveShippingOptionId
                  ? "Перейти к оплате" : "Подтвердить заказ"}
            </button>
            {submitMessage && <p className={styles.formNote} role="alert">{submitMessage}{" "}
              <Link className={styles.retryShipping} href="/info/contacts">Контакты магазина</Link>
            </p>}

          </form>
        </div>
      </fieldset>
    </div>
  );
}
