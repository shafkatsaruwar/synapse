import { defineAuth } from "@aws-amplify/backend";

/**
 * Cognito user pool for Synapse.
 * Email/password replaces Supabase Auth. Sign in with Apple is added in the
 * Cognito console / Amplify secrets after the Apple Services ID is available;
 * the iPhone app keeps the native Apple sheet and exchanges the identity token
 * through the apple-sign-in function.
 */
export const auth = defineAuth({
  loginWith: {
    email: true,
  },
  userAttributes: {
    preferredUsername: { mutable: true, required: false },
  },
});
