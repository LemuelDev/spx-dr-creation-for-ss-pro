// acl01Map.js — Verified against OUTPUT SHEET.xlsx and VBA macros

const ACL01_MAP = {
  topBooking: {
    regNo:             'D2',
    carrierCode:       'F4',
    code:              'P4',
    bookingNo:         'V4',
    page:              'AD4',
    pOff:              'AF4',
    cyCfsNotify:       'E6',
    notifyNo1:         'K6',
    notifyNo2:         'O6',
    notifyNo3:         'S6',
    forwarder:         'Y6',
    blPcs:             'D8', // Verified from OUTPUT row 16: =IF([1]ACL01!D8 = 0, "", [1]ACL01!D8)
    waybill:           'H8',
    freightAsArranged: 'O8',
    attach:            'S8',
  },

  parties: {
    shipperName:      { col: 'B',  startRow: 11, endRow: 12, lineWidth: 35, outputRow: 24 }, // len 70
    shipperAddress:   { col: 'B',  startRow: 14, endRow: 18, lineWidth: 35, outputRow: 25 }, // len 175
    consigneeName:    { col: 'N',  startRow: 11, endRow: 12, lineWidth: 35, outputRow: 27 }, // len 70
    consigneeAddress: { col: 'N',  startRow: 14, endRow: 18, lineWidth: 35, outputRow: 28 }, // len 175
    notifyName:       { col: 'Z',  startRow: 11, endRow: 12, lineWidth: 35, outputRow: 30 }, // len 70
    notifyAddress:    { col: 'Z',  startRow: 14, endRow: 18, lineWidth: 35, outputRow: 31 }, // len 175
    notifyName2:      { col: 'AL', startRow: 11, endRow: 12, lineWidth: 35, outputRow: 33 }, // len 70
    notifyAddress2:   { col: 'AL', startRow: 14, endRow: 18, lineWidth: 35, outputRow: 34 }, // len 175
  },

  vesselAndRouting: {
    vessel:       'F20',
    code:         'P20',
    voy:          'U20',
    porCode:      'E22',
    porName:      'L22',
    porCyCfsCode: 'Y22',
    polCode:      'E24',
    polName:      'L24',
    podCode:      'E26',
    podName:      'L26',
    pod2Code:     'E28',
    pod2Name:     'L28',
    podCyCfsCode: 'Y28',
    fdCode:       'E30',
    fdName:       'L30',
  },

  // 25 lines x 35 chars = 875 chars per item block
  soDescriptionItems: [
    { itemNo: 1,  col: 'B',  startRow: 36, endRow: 60, lineWidth: 35, outputRow: 51 },
    { itemNo: 2,  col: 'N',  startRow: 36, endRow: 60, lineWidth: 35, outputRow: 104 },
    { itemNo: 3,  col: 'Z',  startRow: 36, endRow: 60, lineWidth: 35, outputRow: 157 },
    { itemNo: 4,  col: 'AL', startRow: 36, endRow: 60, lineWidth: 35, outputRow: 210 },
    { itemNo: 5,  col: 'AX', startRow: 36, endRow: 60, lineWidth: 35, outputRow: 263 },
    { itemNo: 6,  col: 'BJ', startRow: 36, endRow: 60, lineWidth: 35, outputRow: 316 },
    { itemNo: 7,  col: 'BV', startRow: 36, endRow: 60, lineWidth: 35, outputRow: 369 },
    { itemNo: 8,  col: 'CH', startRow: 36, endRow: 60, lineWidth: 35, outputRow: 422 },
    { itemNo: 9,  col: 'CT', startRow: 36, endRow: 60, lineWidth: 35, outputRow: 475 },
    { itemNo: 10, col: 'DF', startRow: 36, endRow: 60, lineWidth: 35, outputRow: 528 },
  ],

  bottomOfItem1: {
    hsCode:   'E62',
    noUnits:  'E64',
    unitCode: 'E66',
    unitType: 'E68',
    weight:   'D70',
    m3:       'D72',
  },

  payment: {
    noUnits:         'F76',
    unitCode:        'M76',
    unitType:        'R76',
    weight:          'D78',
    m3:              'L78',
    hsCode:          'U78',
    containerQty:    'F80',
    totalInWords:    'O80',
    prepaidCode:     'F82',
    prepaidLocation: 'O82',
    blIssueCode:     'F84',
    blPlaceName:     'O84',
    paymentCode:     'AD82',
  },

  marks: [
    { markNo: 1, col: 'B', startRow: 88, endRow: 107, lineWidth: 35, outputRow: 868 }, // len 700
    { markNo: 2, col: 'N', startRow: 88, endRow: 107, lineWidth: 35, outputRow: null },
    { markNo: 3, col: 'Z', startRow: 88, endRow: 107, lineWidth: 35, outputRow: null },
  ],

  containers: [
    { index: 1,  containerNo: 'F112',  sealNo: 'F114',  size: 'E116',  type: 'E118',  noUnits: 'E120',  unitCode: 'E122',  cargoTypeCode: 'K122',  unitType: 'E124',  weight: 'D126',  m3: 'D128',  tareWeight: 'E130',  outContainerRow: 886,  outSealRow: 887 },
    { index: 2,  containerNo: 'Q112',  sealNo: 'Q114',  size: 'P116',  type: 'P118',  noUnits: 'P120',  unitCode: 'P122',  cargoTypeCode: 'V122',  unitType: 'P124',  weight: 'O126',  m3: 'O128',  tareWeight: 'P130',  outContainerRow: 923,  outSealRow: 924 },
    { index: 3,  containerNo: 'AB112', sealNo: 'AB114', size: 'AA116', type: 'AA118', noUnits: 'AA120', unitCode: 'AA122', cargoTypeCode: 'AG122', unitType: 'AA124', weight: 'Z126',  m3: 'Z128',  tareWeight: 'AA130', outContainerRow: 960,  outSealRow: 961 },
    { index: 4,  containerNo: 'AM112', sealNo: 'AM114', size: 'AL116', type: 'AL118', noUnits: 'AL120', unitCode: 'AL122', cargoTypeCode: 'AR122', unitType: 'AL124', weight: 'AK126', m3: 'AK128', tareWeight: 'AL130', outContainerRow: 997,  outSealRow: 998 },
    { index: 5,  containerNo: 'AX112', sealNo: 'AX114', size: 'AW116', type: 'AW118', noUnits: 'AW120', unitCode: 'AW122', cargoTypeCode: 'BC122', unitType: 'AW124', weight: 'AV126', m3: 'AV128', tareWeight: 'AW130', outContainerRow: 1034, outSealRow: 1035 },
    { index: 6,  containerNo: 'BI112', sealNo: 'BI114', size: 'BH116', type: 'BH118', noUnits: 'BH120', unitCode: 'BH122', cargoTypeCode: 'BN122', unitType: 'BH124', weight: 'BG126', m3: 'BG128', tareWeight: 'BH130', outContainerRow: 1071, outSealRow: 1072 },
    { index: 7,  containerNo: 'BT112', sealNo: 'BT114', size: 'BS116', type: 'BS118', noUnits: 'BS120', unitCode: 'BS122', cargoTypeCode: 'BY122', unitType: 'BS124', weight: 'BR126', m3: 'BR128', tareWeight: 'BS130', outContainerRow: 1108, outSealRow: 1109 },
    { index: 8,  containerNo: 'CE112', sealNo: 'CE114', size: 'CD116', type: 'CD118', noUnits: 'CD120', unitCode: 'CD122', cargoTypeCode: 'CJ122', unitType: 'CD124', weight: 'CC126', m3: 'CC128', tareWeight: 'CD130', outContainerRow: 1145, outSealRow: 1146 },
    { index: 9,  containerNo: 'CP112', sealNo: 'CP114', size: 'CO116', type: 'CO118', noUnits: 'CO120', unitCode: 'CO122', cargoTypeCode: 'CU122', unitType: 'CO124', weight: 'CN126', m3: 'CN128', tareWeight: 'CO130', outContainerRow: 1182, outSealRow: 1183 },
    { index: 10, containerNo: 'DA112', sealNo: 'DA114', size: 'CZ116', type: 'CZ118', noUnits: 'CZ120', unitCode: 'CZ122', cargoTypeCode: 'DF122', unitType: 'CZ124', weight: 'CY126', m3: 'CY128', tareWeight: 'CZ130', outContainerRow: 1219, outSealRow: 1220 },
    { index: 11, containerNo: 'DL112', sealNo: 'DL114', size: 'DK116', type: 'DK118', noUnits: 'DK120', unitCode: 'DK122', cargoTypeCode: 'DQ122', unitType: 'DK124', weight: 'DJ126', m3: 'DJ128', tareWeight: 'DK130', outContainerRow: 1256, outSealRow: 1257 },
    { index: 12, containerNo: 'DW112', sealNo: 'DW114', size: 'DV116', type: 'DV118', noUnits: 'DV120', unitCode: 'DV122', cargoTypeCode: 'EB122', unitType: 'DV124', weight: 'DU126', m3: 'DU128', tareWeight: 'DV130', outContainerRow: 1293, outSealRow: 1294 },
    { index: 13, containerNo: 'EH112', sealNo: 'EH114', size: 'EG116', type: 'EG118', noUnits: 'EG120', unitCode: 'EG122', cargoTypeCode: 'EM122', unitType: 'EG124', weight: 'EF126', m3: 'EF128', tareWeight: 'EG130', outContainerRow: 1330, outSealRow: 1331 },
    { index: 14, containerNo: 'ES112', sealNo: 'ES114', size: 'ER116', type: 'ER118', noUnits: 'ER120', unitCode: 'ER122', cargoTypeCode: 'EX122', unitType: 'ER124', weight: 'EQ126', m3: 'EQ128', tareWeight: 'ER130', outContainerRow: 1367, outSealRow: 1368 },
  ],

  contactsAndRemarks: {
    faxNo1:             'B134',
    faxNo2:             'M134',
    faxNo3:             'X134',
    shipperMailAddress: { col: 'B', startRow: 137, endRow: 139, lineWidth: 70, outputRows: [606, 607, 608] },
    remarks:            { col: 'B', startRow: 143, endRow: 152, lineWidth: 35, outputRow: 616 }, // len 350
  },
};

module.exports = { ACL01_MAP };