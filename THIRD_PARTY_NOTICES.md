# Third-party notices

The deployment tool Wrangler is pinned in package-lock.json. Its Miniflare dependency uses the ws 8.23.4 override to include the security fixes identified during the release dependency audit. This is a compatible patch-level override. The deployment CLI was exercised with an isolated external relay. Recheck this override and regenerate the lockfile when updating the toolchain.

`public/webauthn.js` is the unmodified browser bundle of `@simplewebauthn/browser` 14.2.0, by Matthew Miller, distributed under the MIT license below. Other package dependencies and development dependencies retain their own licenses; install them from the pinned package lock rather than copying their source into a different license.

## SimpleWebAuthn browser — MIT License

Copyright (c) 2020 Matthew Miller

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## KoPub

No KoPub font binary is included in this repository or public deployment. CSS prefers locally installed KoPub/KoPubWorld Dotum and falls back to a system font. Obtain the publisher's required permissions before adding web/app font binaries or converting/subsetting them. Official distribution page: https://www.kopus.org/biz-electronic-font2/

The project's own source is licensed under the MIT license in `LICENSE`. KoPub is not covered by that license.
