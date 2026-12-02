// modules/txt-generator.js

export function generateTXT(dr) {

  const lines = [];

  lines.push(dr.booking.regNo);
  lines.push(dr.booking.carrierCode);
  lines.push(dr.booking.bookingNo);

  lines.push("");

  lines.push(
    dr.parties.shipper.name.join(" ")
  );

  lines.push(
    dr.parties.shipper.address.join(" ")
  );

  lines.push("");

  lines.push(
    dr.parties.consignee.name.join(" ")
  );

  lines.push(
    dr.parties.consignee.address.join(" ")
  );

  lines.push("");

  return lines.join("\n");
}