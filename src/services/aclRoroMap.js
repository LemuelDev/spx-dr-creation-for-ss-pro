const ACL_RORO_MAP = {
  // TOP BOOKINGS
  topBookings: {
    carrierCode: "F4",
    code: "P4",
    bookingNoRange: "V4:AB4",
    page: "AD4",
    notifyRange: "E6:F6",
    no1: "K6",
    no2: "O6",
    no3: "S6",
    forwarder: "Y6",
    blPcs: "D8",
    waybill: "H8",
    freightAsArrange: "O8",
    attach: "S8",
  },

  // PARTIES (max 35 characters per line/field)
  parties: {
    shipperNameRange: "B11:B12",
    shipperAddressRange: "B14:B18",
    consigneeNameRange: "N11:N12",
    consigneeAddressRange: "N14:N18",
    notifyNameRange: "Z11:Z12",
    notifyAddressRange: "Z14:Z18",
  },

  // VESSEL DETAILS
  vesselDetails: {
    vessel: "F20",
    code: "P20",
    voy: "U20",
    polCode: "E22",
    porName: "L22",
    podCode: "E26",
    podName: "L26",
    fdCode: "E30",
    fdName: "F30",
  },

  // SO DESCRIPTION (max 35 characters per line/field)
  soDescription: {
    itemNo1Range: "B36:B60",
    itemNo2Range: "N36:N60",
    itemNo3Range: "Z36:Z60",
  },

  // ITEM NO.1 TO 3 DETAILS
  itemDetails: {
    item1: {
      hsCode: "E62",
      noUnits: "E64",
      unitCode: "E66",
      unitType: "E68",
      weight: "D70",
      m3: "D72",
    },
    item2: {
      hsCode: "Q62",
      noUnits: "Q64",
      unitCode: "Q66",
      unitType: "Q68",
      weight: "P70",
      m3: "P72",
    },
    item3: {
      hsCode: "AC62",
      noUnits: "AC64",
      unitCode: "AC66",
      unitType: "AC68",
      weight: "AB70",
      m3: "AB72",
    },
  },

  // PAYMENTS
  payments: {
    noUnits: "F76",
    unitCode: "M76",
    unitType: "R76",
    weight: "D78",
    m3: "L78",
    hsCode: "U78",
    noOfUnits: "F80",
    totalInWords: "O80", // Verified from "080"
    prepaidCode: "F82",
    prepaidLocation: "O82", // Verified from "082"
    paymentCode: "AD82",
    blIssueCode: "F84",
    blPlaceName: "O84", // Verified from "084"
    length: "F86",
    width: "N86",
    height: "V86",
  },

  // MARKS (max 35 characters per line/field)
  marks: {
    mark1Range: "B90:B109",
    mark2Range: "N90:N109",
    mark3Range: "Z90:Z109",
  },
};

module.exports = { ACL_RORO_MAP };