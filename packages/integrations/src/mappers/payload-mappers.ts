import type { ExtractedDocument } from '@ocr-mvp/core';

/**
 * Unwraps `{ value, confidence }` entries from an `ExtractedDocument` into plain key-value pairs.
 */
export function flattenFields(doc: ExtractedDocument): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(doc.fields)) {
    if (field && field.value !== undefined) {
      result[key] = field.value;
    }
  }
  return result;
}

function pickString(fields: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = fields[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return undefined;
}

function pickNumber(fields: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const val = fields[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === 'string' && val.trim().length > 0) {
      const parsed = Number(val.replace(/[^0-9.-]/g, ''));
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return undefined;
}

function compactObject<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== '') {
      out[k] = v;
    }
  }
  return out;
}

export type ErpEntity = 'invoice' | 'expense' | 'purchase_order' | 'contact';

/**
 * Maps an `ExtractedDocument` into a normalized ERP payload for the given entity type.
 */
export function mapErpPayload(
  doc: ExtractedDocument,
  targetEntity: string,
): Record<string, unknown> {
  const fields = flattenFields(doc);

  if (targetEntity === 'contact') {
    return compactObject({
      entityType: 'contact',
      fullName: pickString(fields, 'fullName', 'customerName', 'vendorName'),
      company: pickString(fields, 'company', 'vendorName', 'merchantName', 'customerName'),
      jobTitle: pickString(fields, 'jobTitle'),
      email: pickString(fields, 'email'),
      phone: pickString(fields, 'phone'),
      website: pickString(fields, 'website'),
      address: pickString(fields, 'address', 'shippingAddress'),
      warnings: doc.warnings,
    });
  }

  const vendorOrMerchant = pickString(
    fields,
    'vendorName',
    'merchantName',
    'sender',
    'company',
  );
  const referenceNumber = pickString(
    fields,
    'invoiceNumber',
    'receiptNumber',
    'poNumber',
    'referenceNumber',
  );
  const documentDate = pickString(
    fields,
    'invoiceDate',
    'transactionDate',
    'orderDate',
    'documentDate',
    'issueDate',
    'date',
  );
  const currency = pickString(fields, 'currency') ?? 'USD';
  const subtotal = pickNumber(fields, 'subtotal');
  const taxAmount = pickNumber(fields, 'taxAmount');
  const total = pickNumber(fields, 'totalAmount', 'total');

  const base: Record<string, unknown> = compactObject({
    entityType: targetEntity,
    vendor: vendorOrMerchant,
    number: referenceNumber,
    date: documentDate,
    currency,
    subtotal,
    taxAmount,
    total,
  });

  if (targetEntity === 'invoice') {
    Object.assign(
      base,
      compactObject({
        dueDate: pickString(fields, 'dueDate'),
        customerName: pickString(fields, 'customerName'),
        paymentTerms: pickString(fields, 'paymentTerms'),
      }),
    );
  } else if (targetEntity === 'expense') {
    Object.assign(
      base,
      compactObject({
        merchant: vendorOrMerchant,
        tipAmount: pickNumber(fields, 'tipAmount'),
        paymentMethod: pickString(fields, 'paymentMethod'),
      }),
    );
  } else if (targetEntity === 'purchase_order') {
    Object.assign(
      base,
      compactObject({
        deliveryDate: pickString(fields, 'deliveryDate'),
        buyerName: pickString(fields, 'buyerName'),
        shippingAddress: pickString(fields, 'shippingAddress'),
      }),
    );
  } else {
    throw new Error(`Unsupported ERP target entity: "${targetEntity}"`);
  }

  base.lineItems = doc.lineItems.map((item) => ({ ...item }));
  base.warnings = [...doc.warnings];
  return base;
}

export type HubSpotEntity = 'contact' | 'company' | 'deal';

/**
 * Maps an `ExtractedDocument` into HubSpot CRM v3 `{ properties: { ... } }` format.
 */
export function mapHubSpotPayload(
  doc: ExtractedDocument,
  targetEntity: string,
): { properties: Record<string, unknown> } {
  const fields = flattenFields(doc);

  if (targetEntity === 'contact') {
    const fullName = pickString(fields, 'fullName', 'customerName');
    let firstname: string | undefined;
    let lastname: string | undefined;
    if (fullName) {
      const parts = fullName.split(/\s+/);
      firstname = parts[0];
      if (parts.length > 1) {
        lastname = parts.slice(1).join(' ');
      }
    }

    return {
      properties: compactObject({
        firstname,
        lastname,
        email: pickString(fields, 'email'),
        phone: pickString(fields, 'phone'),
        company: pickString(fields, 'company', 'vendorName', 'merchantName'),
        jobtitle: pickString(fields, 'jobTitle'),
        website: pickString(fields, 'website'),
        address: pickString(fields, 'address'),
      }),
    };
  }

  if (targetEntity === 'company') {
    const website = pickString(fields, 'website');
    let domain: string | undefined;
    if (website) {
      domain = website.replace(/^https?:\/\//i, '').split('/')[0];
    }

    return {
      properties: compactObject({
        name: pickString(fields, 'company', 'vendorName', 'merchantName', 'customerName'),
        domain,
        phone: pickString(fields, 'phone'),
        address: pickString(fields, 'address', 'shippingAddress'),
      }),
    };
  }

  if (targetEntity === 'deal') {
    const vendor = pickString(fields, 'vendorName', 'merchantName', 'customerName', 'company');
    const refNumber = pickString(
      fields,
      'invoiceNumber',
      'poNumber',
      'receiptNumber',
      'referenceNumber',
    );
    const dealname =
      pickString(fields, 'title') ??
      (vendor && refNumber ? `${vendor} - ${refNumber}` : vendor ?? refNumber ?? 'OCR Deal');

    return {
      properties: compactObject({
        dealname,
        amount: pickNumber(fields, 'totalAmount', 'total', 'subtotal'),
        closedate: pickString(
          fields,
          'dueDate',
          'deliveryDate',
          'invoiceDate',
          'orderDate',
          'transactionDate',
          'documentDate',
          'issueDate',
          'date',
        ),
        pipeline: 'default',
        dealstage: 'appointmentscheduled',
      }),
    };
  }

  throw new Error(`Unsupported HubSpot target entity: "${targetEntity}"`);
}
