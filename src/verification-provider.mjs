// Functional transport-test fixture only. Never used for the normal persisted device store.
export function verificationCredentials() {
  return {
    async generateRegistrationOptions(options) { return { challenge: 'registration-fixture', rp: { id: options.rpID, name: options.rpName }, user: { id: 'fixture', name: options.userName, displayName: options.userDisplayName }, pubKeyCredParams: [], authenticatorSelection: options.authenticatorSelection }; },
    async verifyRegistrationResponse(options) { if (options.response?.challenge !== options.expectedChallenge || options.response?.fixture !== true || !options.requireUserVerification) throw new Error('Invalid functional fixture'); return { verified: true, registrationInfo: { userVerified: true, credential: { id: options.response.id, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ['internal'] } } }; },
    async generateAuthenticationOptions(options) { return { challenge: 'authentication-fixture', rpId: options.rpID, userVerification: options.userVerification }; },
    async verifyAuthenticationResponse(options) { if (options.response?.challenge !== options.expectedChallenge || options.response?.fixture !== true || !options.requireUserVerification) throw new Error('Invalid functional fixture'); return { verified: true, authenticationInfo: { newCounter: options.credential.counter + 1 } }; }
  };
}
