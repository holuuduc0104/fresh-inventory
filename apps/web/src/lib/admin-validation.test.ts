import { describe, expect, it } from "vitest";
import {
  validateCreateUser,
  validateProductParameters,
  validateResetPassword,
  validateStoreForm,
} from "@/lib/admin-validation";

describe("validateProductParameters", () => {
  it("accepts positive integers for days/multiple and positive decimals for costs", () => {
    const res = validateProductParameters({
      leadTimeDays: "2",
      shelfLifeDays: "5",
      shortageCost: "2.5",
      wasteCost: "1.25",
      orderMultiple: "6",
    });
    expect(res.error).toBeNull();
    expect(res.value).toEqual({
      lead_time_days: 2,
      shelf_life_days: 5,
      shortage_cost: 2.5,
      waste_cost: 1.25,
      order_multiple: 6,
    });
  });

  it("rejects zero, negative, or non-integer lead/shelf/multiple and non-positive costs", () => {
    expect(
      validateProductParameters({
        leadTimeDays: "0",
        shelfLifeDays: "5",
        shortageCost: "2",
        wasteCost: "1",
        orderMultiple: "1",
      }).error
    ).toContain("Lead time");

    expect(
      validateProductParameters({
        leadTimeDays: "1.5",
        shelfLifeDays: "5",
        shortageCost: "2",
        wasteCost: "1",
        orderMultiple: "1",
      }).error
    ).toContain("Lead time");

    expect(
      validateProductParameters({
        leadTimeDays: "1",
        shelfLifeDays: "5",
        shortageCost: "0",
        wasteCost: "1",
        orderMultiple: "1",
      }).error
    ).toContain("Shortage cost");

    expect(
      validateProductParameters({
        leadTimeDays: "1",
        shelfLifeDays: "5",
        shortageCost: "2",
        wasteCost: "-1",
        orderMultiple: "1",
      }).error
    ).toContain("Waste cost");
  });
});

describe("validateStoreForm, validateCreateUser, validateResetPassword", () => {
  it("validates store name and city", () => {
    expect(validateStoreForm({ name: "", city: "Quito" })).toBe("Enter a store name.");
    expect(validateStoreForm({ name: "Store 3", city: " " })).toBe("Enter a city.");
    expect(validateStoreForm({ name: "Store 3", city: "Quito" })).toBeNull();
  });

  it("enforces email format and minimum 10-character password", () => {
    expect(
      validateCreateUser({
        name: "Staff",
        email: "bad-email",
        password: "StrongPass123",
      })
    ).toContain("valid email");

    expect(
      validateCreateUser({
        name: "Staff",
        email: "staff@freshinventory.local",
        password: "Short1234",
      })
    ).toContain("10 characters");

    expect(
      validateCreateUser({
        name: "Staff",
        email: "staff@freshinventory.local",
        password: "StrongPass1234",
      })
    ).toBeNull();
  });

  it("validates reset password length and confirmation match", () => {
    expect(validateResetPassword("Short1234", "Short1234")).toContain("10 characters");
    expect(validateResetPassword("StrongPass1234", "Mismatch1234")).toContain("do not match");
    expect(validateResetPassword("StrongPass1234", "StrongPass1234")).toBeNull();
  });
});
