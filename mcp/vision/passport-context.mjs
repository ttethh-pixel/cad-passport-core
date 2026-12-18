export function passportScope(record){
 return {drawing_id:record.drawing_id,source_sha256:record.source.sha256,revision:record.revision};
}
