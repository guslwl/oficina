const CONNECTIVES = new Set(
  (
    "a à ao aos após as às até com como contra da das de desde do dos dum duma dumas duns e em entre " +
    "mas na nas nem no nos num numa numas nuns o os ou para pela pelas pelo pelos perante pois por que se sem sob sobre"
  ).split(" "),
);

export function capitalizeFieldWords(value: string): string {
  let parenthesesDepth = 0;
  let followsPunctuation = false;

  return value.replace(/\s+|[\p{L}\p{M}\p{N}]+|./gu, (token) => {
    if (/^\s/u.test(token)) {
      return token;
    }

    if (token === "(") {
      parenthesesDepth += 1;
    } else if (token === ")") {
      parenthesesDepth = Math.max(0, parenthesesDepth - 1);
    }

    const shouldFormat =
      parenthesesDepth === 0 && !followsPunctuation && /^\p{L}[\p{L}\p{M}]*$/u.test(token);
    followsPunctuation = /\p{P}/u.test(token);
    if (!shouldFormat) {
      return token;
    }

    const lowercase = token.toLocaleLowerCase("pt-BR");
    return CONNECTIVES.has(lowercase.normalize("NFC"))
      ? lowercase
      : token.replace(/^\p{L}/u, (first) => first.toLocaleUpperCase("pt-BR"));
  });
}

export function capitalizeEditedFieldWords(value: string, initialValue: string): string {
  return value === initialValue ? value : capitalizeFieldWords(value);
}
