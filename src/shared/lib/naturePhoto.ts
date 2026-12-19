// The observer is not necessarily the photographer. Only display an original
// iNaturalist preview with its own explicit public-domain dedication and credit.
export function naturePhoto(value: unknown) {
  const empty = { photo: null, photoCredit: null, photoLicense: null };
  if (!value || typeof value !== 'object') return empty;
  const source = value as Record<string, unknown>;
  if (
    source.hidden ||
    source.license_code !== 'cc0' ||
    typeof source.attribution !== 'string' ||
    !source.attribution.trim() ||
    typeof source.url !== 'string' ||
    !/^https:\/\/(?:inaturalist-open-data\.s3\.amazonaws\.com|static\.inaturalist\.org)\/photos\/\d+\/square\.\w+$/.test(
      source.url,
    )
  )
    return empty;
  return {
    photo: source.url.replace('/square.', '/medium.'),
    photoCredit: source.attribution.trim(),
    photoLicense: 'cc0' as const,
  };
}
