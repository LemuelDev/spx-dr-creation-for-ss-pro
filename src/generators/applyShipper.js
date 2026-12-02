const fixedWidth = require("./fixedWidth");
const setOutputLine = require("./setOutputLine");

function applyShipper(outputLines, dr) {

    setOutputLine(
        outputLines,
        24,
        fixedWidth(dr.shipper.name1, 35) +
        fixedWidth(dr.shipper.name2, 35)
    );

    setOutputLine(
        outputLines,
        25,
        fixedWidth(dr.shipper.address1, 35) +
        fixedWidth(dr.shipper.address2, 35) +
        fixedWidth(dr.shipper.address3, 35) +
        fixedWidth(dr.shipper.address4, 35) +
        fixedWidth(dr.shipper.address5, 35)
    );
}

module.exports = applyShipper;