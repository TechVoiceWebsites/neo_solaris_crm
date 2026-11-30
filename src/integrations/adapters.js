import crypto from "node:crypto";

const hmacOk = (secret, raw, sig) => {
  if (!secret || !sig || !raw) return false;
  const a = Buffer.from(crypto.createHmac("sha256", secret).update(raw).digest("hex"));
  const b = Buffer.from(String(sig).replace(/^sha256=/, ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Strips +91, 91, spaces, hyphens and keeps the last 10 digits for Indian mobile numbers
const cleanPhone = (phone) => {
  if (!phone) return "";
  const digits = String(phone).replace(/\D/g, "");
  if (digits.length > 10 && digits.startsWith("91")) {
    return digits.slice(-10);
  }
  return digits.slice(-10);
};

export const adapters = {
  WEBSITE: {
    name: "Website",
    configured: () => !!process.env.WEBSITE_WEBHOOK_SECRET,
    verify: (req) =>
      hmacOk(process.env.WEBSITE_WEBHOOK_SECRET, req.rawBody, req.headers["x-signature"]),
    normalize: (b) => ({
      externalId: b.submissionId || `web_${Date.now()}`,
      data: {
        customerName: b.name || b.fullName || "Website Visitor",
        phone: cleanPhone(b.phone || b.mobile),
        email: b.email || "",
        company: b.company || "",
        city: b.city || b.district || "",
        requirement: b.requirement || "Website Solar Enquiry",
        description: b.message || "",
        estimatedValue: Number(b.estimatedValue || 0),
      },
    }),
  },

  INDIAMART: {
    name: "IndiaMART",
    configured: () =>
      !!(process.env.INDIAMART_WEBHOOK_SECRET || process.env.INDIAMART_CRM_KEY),
    needs: "Gmail Auto-Forwarding Webhook Secret (No API key required)",
    verify: (req) => {
      const emailSecret = process.env.INDIAMART_WEBHOOK_SECRET;
      if (emailSecret && req.headers["x-webhook-secret"] === emailSecret) {
        return true;
      }
      const apiKey = process.env.INDIAMART_CRM_KEY;
      if (
        apiKey &&
        (req.headers["x-api-key"] === apiKey || req.query.glusr_crm_key === apiKey)
      ) {
        return true;
      }
      return false;
    },
    normalize: (b) => {
      const item = Array.isArray(b.RESPONSE) ? b.RESPONSE[0] : b;
      return {
        externalId:
          item.UNIQUE_QUERY_ID || item.emailMessageId || `im_email_${Date.now()}`,
        data: {
          customerName:
            item.SENDER_NAME || item.sender_name || item.name || "IndiaMART Enquiry",
          phone: cleanPhone(
            item.SENDER_MOBILE || item.sender_mobile || item.phone || item.mobile
          ),
          email: item.SENDER_EMAIL || item.sender_email || item.email || "",
          company: item.SENDER_COMPANY || item.sender_company || item.company || "",
          city: item.SENDER_CITY || item.sender_city || item.city || "",
          requirement:
            item.SUBJECT ||
            item.QUERY_PRODUCT_NAME ||
            item.product ||
            "IndiaMART Solar Enquiry",
          description:
            item.QUERY_MESSAGE || item.query_message || item.message || "",
          estimatedValue: Number(item.estimated_value || item.estimatedValue || 0),
        },
      };
    },
  },

  PUREPOWER: {
    name: "PUREPower Referrals",
    configured: () => !!process.env.PUREPOWER_WEBHOOK_SECRET,
    needs: "Agreed referral data format and shared secret from PUREPower",
    verify: (req) =>
      hmacOk(process.env.PUREPOWER_WEBHOOK_SECRET, req.rawBody, req.headers["x-signature"]),
    normalize: (b) => ({
      externalId: b.referralId || `pp_${Date.now()}`,
      data: {
        customerName: b.customerName || b.name || "PuREPower Referral",
        phone: cleanPhone(b.mobile || b.phone),
        email: b.email || "",
        company: b.companyName || b.company || "",
        city: b.location || b.city || "",
        requirement: b.systemCapacity || b.requirement || "PuREPower BESS / Solar Referral",
        description: b.notes || b.description || "",
        estimatedValue: Number(b.estimatedValue || 0),
      },
    }),
  },

  META: {
    name: "Facebook / Instagram",
    configured: () => !!process.env.META_APP_SECRET,
    needs: "Meta app, Lead Ads webhook subscription, app secret and page access token",
    verify: (req) =>
      hmacOk(process.env.META_APP_SECRET, req.rawBody, req.headers["x-hub-signature-256"]),

    // Fetch real customer fields from Meta Graph API using leadgen_id
    fetchLead: async (payload) => {
      const value = payload?.entry?.[0]?.changes?.[0]?.value;
      const leadgenId = value?.leadgen_id || payload?.leadgen_id;
      const pageToken = process.env.META_PAGE_ACCESS_TOKEN;

      if (!leadgenId || !pageToken) return payload;

      const url = `https://graph.facebook.com/v21.0/${leadgenId}?fields=id,created_time,field_data,ad_name,campaign_name,form_id&access_token=${pageToken}`;
      const res = await fetch(url);
      const json = await res.json();

      if (!res.ok || json.error) {
        throw new Error(json?.error?.message || "Failed to fetch Meta lead details");
      }

      const fields = {};
      for (const f of json.field_data || []) {
        const key = String(f.name || "").toLowerCase();
        const val = Array.isArray(f.values) ? f.values[0] : "";
        fields[key] = val;
      }

      return {
        leadgen_id: json.id || leadgenId,
        full_name: fields.full_name || fields.name || "Social Media Lead",
        phone_number: fields.phone_number || fields.phone || fields.mobile || "",
        email: fields.email || "",
        company_name: fields.company_name || fields.company || "",
        city: fields.city || fields.location || "",
        campaign_name: json.campaign_name || json.ad_name || "Meta Lead Ad",
        message: Object.entries(fields)
          .filter(([k]) => !["full_name", "name", "phone_number", "phone", "mobile", "email", "city"].includes(k))
          .map(([k, v]) => `${k}: ${v}`)
          .join(" | "),
      };
    },

    normalize: (b) => ({
      externalId: b.leadgen_id || `meta_${Date.now()}`,
      data: {
        customerName: b.full_name || b.name || "Social Media Lead",
        phone: cleanPhone(b.phone_number || b.phone),
        email: b.email || "",
        company: b.company_name || "",
        city: b.city || "",
        requirement: b.campaign_name || b.ad_name || b.requirement || "Meta Ad Campaign Lead",
        description: b.message || "",
        estimatedValue: Number(b.estimatedValue || 0),
      },
    }),
  },
};