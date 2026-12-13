// Settings for the whole site (Explore, Plan, Guides, Flights). This file is public: nothing secret goes in it.
// supabaseUrl: Project URL, e.g. https://abcdefgh.supabase.co
// supabaseKey: the PUBLISHABLE key (sb_publishable_...) or legacy "anon" key.
//              It is meant to be public. NEVER paste the secret / service_role key here.
// captcha:     the check that a person, not a script, is signing up. provider is "turnstile" (Cloudflare) or "hcaptcha";
//              siteKey is the PUBLIC key of that service. Its secret key goes into Supabase only, never here.
//              Leave siteKey empty for no check (then switch the check off in Supabase too, or nobody can sign in).
// contact:     an email address shown on the privacy note, for questions about people's data. Optional.
window.TRIP_CONFIG = {
  supabaseUrl: "https://qzkfitylxfnjnvwqwzmz.supabase.co",
  supabaseKey: "sb_publishable_qg8CxjLR_U1GRSbBo-mLjg_jW4UvQ6H",
  captcha: { provider: "turnstile", siteKey: "" },
  contact: ""
};
