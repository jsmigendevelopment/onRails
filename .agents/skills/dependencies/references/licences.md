# Licences

The licence comparison for `dependencies` rules 7 to 9. Load it at the licence step (rule 6), once you have the SPDX id of the exact version you ship. The rule numbers match the skill's.

7. **Safe for a product that may be closed-source or sold as a service:** MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD, Zlib, Unlicense, CC0-1.0, BSL-1.0 (the Boost licence), BlueOak-1.0.0, Python-2.0 and CC-BY-4.0 (the last three come with most JavaScript build toolchains). MPL-2.0 is fine to use, but changes you make to its files must be published.
8. **Not allowed in shipped code:** AGPL, SSPL, BUSL-1.1 (Business Source), FSL, Elastic, any PolyForm licence, Commons Clause and other "source-available" licences with use limits. GPL is for reading ideas only; never bundle or link it. LGPL only if linked dynamically and unmodified. If nothing allowed fits, build it yourself.
9. **Read the SPDX id, not the acronym.** BSL-1.0 is permissive Boost; BUSL-1.1 is restricted Business Source. Server parts are often licensed differently from client SDKs, so check the part you actually run.
