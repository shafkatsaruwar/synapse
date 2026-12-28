/**
 * Metro stub used when EXPO_PUBLIC_CLOUD_BACKEND is not "amplify".
 * Keeps aws-amplify out of the default OTA bundle. Current store builds do
 * not include @aws-amplify/react-native.
 */
function unavailable() {
  throw new Error("Amplify is not enabled in this build.");
}

module.exports = {
  Amplify: { configure: unavailable },
  confirmResetPassword: unavailable,
  deleteUser: unavailable,
  fetchAuthSession: unavailable,
  getCurrentUser: unavailable,
  resetPassword: unavailable,
  signIn: unavailable,
  signOut: unavailable,
  signUp: unavailable,
  updateUserAttributes: unavailable,
  downloadData: unavailable,
  remove: unavailable,
  uploadData: unavailable,
  loadGetRandomValues: function () {},
  loadUrlPolyfill: function () {},
  loadAsyncStorage: function () {},
  loadGetRandomBase64: function () {},
};
