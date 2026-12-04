export const routeLabels = {
  fastest: "سریع‌ترین مسیر",
  fewest: "کمترین تعویض خط",
  shortest: "کمترین توقف",
};

export function resetRoutePicker(select, labels = routeLabels) {
  const options = Object.entries(labels).map(([key, label]) => new Option(label, key));
  select.replaceChildren(...options);
  select.value = "fastest";
}
