import { type ClientSchema, a, defineData } from "@aws-amplify/backend";

const schema = a.schema({
  UserBackup: a
    .model({
      userId: a.string().required(),
      storagePath: a.string().required(),
      updatedAt: a.datetime().required(),
    })
    .identifier(["userId"])
    .authorization((allow) => [allow.ownerDefinedIn("userId")]),

  Doctor: a
    .model({
      userId: a.string().required(),
      name: a.string().required(),
      specialty: a.string(),
      createdAt: a.datetime(),
    })
    .authorization((allow) => [allow.ownerDefinedIn("userId")]),

  Appointment: a
    .model({
      userId: a.string().required(),
      doctorId: a.string(),
      doctorName: a.string().required(),
      specialty: a.string(),
      date: a.string().required(),
      time: a.string(),
      location: a.string(),
      notes: a.string(),
      isRecurring: a.boolean(),
      repeatInterval: a.integer(),
      repeatUnit: a.string(),
      repeatEndDate: a.string(),
      parentRecurringId: a.string(),
      status: a.string(),
    })
    .authorization((allow) => [allow.ownerDefinedIn("userId")]),

  MedicationEnforcerEntitlement: a
    .model({
      userId: a.string().required(),
      enabled: a.boolean().required(),
      updatedAt: a.datetime(),
    })
    .identifier(["userId"])
    .authorization((allow) => [allow.ownerDefinedIn("userId").to(["read"])]),
});

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: "userPool",
  },
});
