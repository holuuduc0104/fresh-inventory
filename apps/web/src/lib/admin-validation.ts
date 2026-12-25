export interface ProductParameterDraft {
  leadTimeDays: string;
  shelfLifeDays: string;
  shortageCost: string;
  wasteCost: string;
  orderMultiple: string;
}

export interface ParsedProductParameters {
  lead_time_days: number;
  shelf_life_days: number;
  shortage_cost: number;
  waste_cost: number;
  order_multiple: number;
}

export function validateProductParameters(draft: ProductParameterDraft): {
  error: string | null;
  value: ParsedProductParameters | null;
} {
  const lead = Number(draft.leadTimeDays);
  const shelf = Number(draft.shelfLifeDays);
  const shortage = Number(draft.shortageCost);
  const waste = Number(draft.wasteCost);
  const multiple = Number(draft.orderMultiple);

  if (!Number.isInteger(lead) || lead < 1) {
    return {
      error: "Lead time must be a whole number of at least 1 day.",
      value: null,
    };
  }
  if (!Number.isInteger(shelf) || shelf < 1) {
    return {
      error: "Shelf life must be a whole number of at least 1 day.",
      value: null,
    };
  }
  if (!Number.isFinite(shortage) || shortage <= 0) {
    return {
      error: "Shortage cost must be greater than 0.",
      value: null,
    };
  }
  if (!Number.isFinite(waste) || waste <= 0) {
    return {
      error: "Waste cost must be greater than 0.",
      value: null,
    };
  }
  if (!Number.isInteger(multiple) || multiple < 1) {
    return {
      error: "Order multiple must be a whole number of at least 1.",
      value: null,
    };
  }

  return {
    error: null,
    value: {
      lead_time_days: lead,
      shelf_life_days: shelf,
      shortage_cost: shortage,
      waste_cost: waste,
      order_multiple: multiple,
    },
  };
}

export function validateStoreForm(draft: {
  name: string;
  city: string;
}): string | null {
  if (!draft.name.trim()) {
    return "Enter a store name.";
  }
  if (!draft.city.trim()) {
    return "Enter a city.";
  }
  return null;
}

export function validateCreateUser(draft: {
  name: string;
  email: string;
  password: string;
}): string | null {
  if (!draft.name.trim()) {
    return "Enter the user's full name.";
  }
  const email = draft.email.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "Enter a valid email address.";
  }
  if (draft.password.length < 10) {
    return "Password must be at least 10 characters.";
  }
  return null;
}

export function validateResetPassword(
  password: string,
  confirmPassword: string
): string | null {
  if (password.length < 10) {
    return "Password must be at least 10 characters.";
  }
  if (password !== confirmPassword) {
    return "Passwords do not match.";
  }
  return null;
}
