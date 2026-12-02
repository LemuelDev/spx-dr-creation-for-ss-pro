// modules/dr-builder.js

export function buildDRData(formData) {
  const s = formData.s;

  return {
    booking: {
      regNo: s.reg,
      carrier: s.carrier,
      carrierCode: s.carrierCode,
      bookingNo: s.booking,
      page: s.page,
      poff: s.poff,
      forwarder: s.fwd,
      waybill: s.waybill
    },

    parties: {
      shipper: {
        name: toLines(s.shN),
        address: toLines(s.shA)
      },

      consignee: {
        name: toLines(s.coN),
        address: toLines(s.coA)
      },

      notify: {
        name: toLines(s.ntN),
        address: toLines(s.ntA)
      }
    },

    routing: {
      vessel: s.vessel,
      vesselCode: s.vesselCode,
      voyage: s.voy,

      porName: s.porN,
      porCode: s.porC,
      porCY: s.porX,

      polName: s.polN,
      polCode: s.polC,

      podName: s.podN,
      podCode: s.podC,

      deliveryName: s.delN,
      deliveryCode: s.delC,
      deliveryCY: s.delX,

      fdName: s.fdN,
      fdCode: s.fdC
    },

    payments: {
      units: s.tUnits,
      weight: s.tWeight,
      m3: s.tM3,
      unitCode: s.pUc,
      unitType: s.pUt,
      hsCode: s.tHs,

      containerQty: s.cQty,
      containerWords: s.cWords,

      prepaidLocation: s.preL,
      prepaidCode: s.preC,
      paymentCode: s.payC,

      blPlace: s.blL,
      blCode: s.blC
    },

    items: formData.items || [],

    marks: formData.marks || [],

    containers: formData.cons || [],

    contact: {
      fax1: s.fax1,
      fax2: s.fax2,
      fax3: s.fax3,

      mail: toLines(s.mail),

      remarks: toLines(s.rem)
    }
  };
}

function toLines(value) {
  return (value || "")
    .split("\n")
    .map(x => x.trim())
    .filter(Boolean);
}