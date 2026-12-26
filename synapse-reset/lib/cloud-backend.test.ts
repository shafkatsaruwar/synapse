import assert from "node:assert/strict";
import { getCloudBackend } from "./cloud-backend";

const previous = process.env.EXPO_PUBLIC_CLOUD_BACKEND;

process.env.EXPO_PUBLIC_CLOUD_BACKEND = "";
assert.equal(getCloudBackend(), "supabase");

process.env.EXPO_PUBLIC_CLOUD_BACKEND = "amplify";
assert.equal(getCloudBackend(), "amplify");

process.env.EXPO_PUBLIC_CLOUD_BACKEND = "AMPLIFY";
assert.equal(getCloudBackend(), "amplify");

process.env.EXPO_PUBLIC_CLOUD_BACKEND = "other";
assert.equal(getCloudBackend(), "supabase");

if (previous === undefined) delete process.env.EXPO_PUBLIC_CLOUD_BACKEND;
else process.env.EXPO_PUBLIC_CLOUD_BACKEND = previous;

console.log("cloud-backend tests passed");
