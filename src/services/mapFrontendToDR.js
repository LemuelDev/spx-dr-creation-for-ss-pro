// mapFrontendToDR.js
// Converts frontend collect() output { s, items, marks, cons }
// into the payload expected by DockReceiptTxtService.generateTxt()

const splitLines = (val) => {
  if (Array.isArray(val)) return val.map((v) => String(v ?? ''));
  if (val === undefined || val === null || val === '') return [];
  return String(val).replace(/\r/g, '').split('\n');
};

function mapFrontendToDR(body = {}) {
  const s = body.s || {};
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const rawMarks = Array.isArray(body.marks) ? body.marks : [];
  const rawCons = Array.isArray(body.cons) ? body.cons : [];

  // Item 1 bottom totals/codes (also mirrored in payment if needed)
  const item1 = rawItems[0] || {};

  return {
    topBooking: {
      regNo: s.reg ?? '',
      carrierCode: s.carrier ?? s.carrierCode ?? '',
      code: s.carrierCode ?? '',
      bookingNo: s.booking ?? '',
      page: s.page ?? '',
      pOff: s.poff ?? '',
      cyCfsNotify: s.cyNotify ?? '',
      notifyNo1: s.n1 ?? '',
      notifyNo2: s.n2 ?? '',
      notifyNo3: s.n3 ?? '',
      forwarder: s.fwd ?? '',
      blPcs: s.blPcs ?? '',
      waybill: s.waybill ?? '',
      freightAsArranged: s.fag ?? '',
      attach: s.attach ?? '',
    },

    parties: {
      shipperName: splitLines(s.shN),
      shipperAddress: splitLines(s.shA),
      consigneeName: splitLines(s.coN),
      consigneeAddress: splitLines(s.coA),
      notifyName: splitLines(s.ntN),
      notifyAddress: splitLines(s.ntA),
      notifyName2: splitLines(s.nt2N),
      notifyAddress2: splitLines(s.nt2A),
    },

    vesselAndRouting: {
      vessel: s.vessel ?? '',
      code: s.vesselCode ?? '',
      voy: s.voy ?? '',
      porCode: s.porC ?? '',
      porName: s.porN ?? '',
      porCyCfsCode: s.porX ?? '',
      polCode: s.polC ?? '',
      polName: s.polN ?? '',
      podCode: s.podC ?? '',
      podName: s.podN ?? '',
      pod2Code: s.delC ?? '',
      pod2Name: s.delN ?? '',
      podCyCfsCode: s.delX ?? '',
      fdCode: s.fdC ?? '',
      fdName: s.fdN ?? '',
    },

    // Up to 10 SO description items (rows 36..60)
    items: rawItems.slice(0, 10).map((item) => splitLines(item.desc)),

    bottomOfItem1: {
      hsCode: item1.hs ?? '',
      noUnits: item1.units ?? s.tUnits ?? '',
      unitCode: item1.uc ?? s.pUc ?? '',
      unitType: item1.ut ?? s.pUt ?? '',
      weight: item1.wt ?? s.tWeight ?? '',
      m3: item1.m3 ?? s.tM3 ?? '',
    },

    payment: {
      noUnits: s.tUnits ?? '',
      unitCode: s.pUc ?? '',
      unitType: s.pUt ?? '',
      weight: s.tWeight ?? '',
      m3: s.tM3 ?? '',
      hsCode: s.tHs ?? '',
      containerQty: s.cQty ?? '',
      totalInWords: s.cWords ?? '',
      prepaidCode: s.preC ?? '',
      prepaidLocation: s.preL ?? '',
      blIssueCode: s.blC ?? '',
      blPlaceName: s.blL ?? '',
      paymentCode: s.payC ?? '',
    },

    // Up to 3 marks (rows 88..107)
    marks: rawMarks.slice(0, 3).map((mark) => splitLines(mark.mk)),

    // Up to 14 containers
    containers: rawCons.slice(0, 14).map((c) => ({
      containerNo: c.no ?? '',
      sealNo: c.seal ?? '',
      size: c.size ?? '',
      type: c.type ?? '',
      noUnits: c.units ?? '',
      unitCode: c.uc ?? '',
      cargoTypeCode: c.ctc ?? '',
      unitType: c.ut ?? '',
      weight: c.wt ?? '',
      m3: c.m3 ?? '',
      tareWeight: c.tare ?? '',
    })),

    contactsAndRemarks: {
      faxNo1: s.fax1 ?? '',
      faxNo2: s.fax2 ?? '',
      faxNo3: s.fax3 ?? '',
      shipperMailAddress: splitLines(s.mail),
      remarks: splitLines(s.rem),
    },
  };
}

module.exports = { mapFrontendToDR };