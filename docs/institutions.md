# Institutional email policy

Campus Club accepts an institutional email only when its normalized domain exactly matches an approved entry in `config/institutions.json`, the entry's country is `PK`, and the domain ends in `.edu.pk`. A `.edu.pk` suffix alone is not approval. Google sign-in does not bypass this check or the institutional-email OTP.

The initial registry contains eight main institution domains. Each institution's official contact page supports its location in Pakistan. These records are a starting allowlist, not a complete directory of Pakistani universities or a claim of university endorsement. Sources were checked on 19 November 2026.

| Approved exact domain | Institution | Location evidence |
| --- | --- | --- |
| `comsats.edu.pk` | COMSATS University Islamabad | [Official contact directory](https://ww2.comsats.edu.pk/lifeskills/Contact): Park Road, Tarlai Kalan, Islamabad. |
| `iba.edu.pk` | Institute of Business Administration, Karachi | [Official contact page](https://www.iba.edu.pk/iba-phone-directory.php): University Road, Karachi, Pakistan. |
| `lums.edu.pk` | Lahore University of Management Sciences | [Official contact page](https://www.lums.edu.pk/contact-us): DHA, Lahore, Pakistan. |
| `neduet.edu.pk` | NED University of Engineering and Technology | [Official international-office contact page](https://international.neduet.edu.pk/contact_us): University Road, Karachi, Pakistan. |
| `nu.edu.pk` | FAST National University of Computer and Emerging Sciences | [Official contact page](https://www.nu.edu.pk/home/ContactUs): university head office in Islamabad, Pakistan. |
| `nust.edu.pk` | National University of Sciences and Technology | [Official IGIS contact page](https://igis.nust.edu.pk/contact/): NUST Campus, H-12, Islamabad, Pakistan. |
| `pu.edu.pk` | University of the Punjab | [Official contact page](https://pu.edu.pk/page/show/contact-us.html): Lahore and Gujranwala, Pakistan. |
| `uet.edu.pk` | University of Engineering and Technology, Lahore | [Official civil-engineering contact page](https://civil.uet.edu.pk/contact-us/): G.T. Road, Lahore, Pakistan. |

## What verification means

A successful OTP proves control of a mailbox at the approved domain at that time. It does not prove current student enrollment, a particular qualification, citizenship, or physical presence in Pakistan. Main institution domains can also issue staff and alumni mailboxes. The account's badge should say "institutional email verified", not "enrollment verified".

If access must be limited strictly to currently enrolled students, use an institution-approved enrollment-verification process or documented student-only directory in addition to this OTP flow. Do not infer student status from a name, roll-number-looking address, `.edu.pk`, or the Google profile.

## Add an institution or student email subdomain

1. Verify the institution's Pakistan address on its official website. Check that it owns and uses the proposed email domain. A website subdomain is not evidence that it issues email accounts there.
2. For a student-specific subdomain, find an official IT guide, student handbook, or institution confirmation documenting that exact mailbox domain. Keep the supporting link in `sourceUrl`; record any additional location source in this document.
3. Add a separate JSON entry with the exact lowercase domain, official institution name, `"country": "PK"`, and the official source URL. Only approve domains ending in `.edu.pk`; exclude `www`, protocols, paths, wildcard entries, and trailing dots.
4. Run the project's validation and institution synchronization/migration command, then deploy the reviewed change. Check that the exact domain succeeds while an unlisted subdomain, a lookalike domain, and a non-Pakistan institution fail.

Subdomains are deliberately not inherited. Approving `nust.edu.pk` does not approve `student.nust.edu.pk`, `seecs.nust.edu.pk`, or any other subdomain. Add one only after checking its use. Likewise, a second institution with a similar name or an international branch requires its own review.

When removing approval, disable the corresponding database institution entry as well as updating this file. Existing sessions must not retain community access through a stale verification flag; authorization should check that the institution remains approved.
