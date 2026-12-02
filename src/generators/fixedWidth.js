function fixedWidth(value, width) {

    value = String(value || "");

    return value
        .slice(0, width)
        .padEnd(width, " ");

}

module.exports = fixedWidth;
