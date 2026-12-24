// OAuth result redirect is accepted only from validated dedicated client context.
export function verifyClient(details,clientId){
 if(!details || details.client?.id!==clientId)throw new Error('This OAuth client is not configured for the Workout Edition.');
}
export function validatedCallback(raw,configured){
 if(typeof raw!=='string'||raw.length>8192)throw new Error('Invalid callback.');
 const dest=new URL(raw),allowed=new URL(configured);
 if(dest.protocol!=='https:'||dest.origin!==allowed.origin||dest.pathname!==allowed.pathname||dest.username||dest.password||dest.hash||allowed.search||allowed.hash)
   throw new Error('OAuth callback did not match the configured host.');
 const seen=new Set(),params=dest.searchParams;
 for(const [key,value] of params){
  if(seen.has(key)||!['code','state','error','error_description'].includes(key)||!value||value.length>4096)
    throw new Error('Invalid callback query.');
  seen.add(key);
 }
 const state=params.get('state'),code=params.get('code'),error=params.get('error');
 if(!state||state.length>2048||!state.trim()||Boolean(code)===Boolean(error)||code&&seen.has('error_description'))
   throw new Error('Invalid callback result.');
 if(error&&!['access_denied','invalid_request','unauthorized_client','unsupported_response_type','invalid_scope','server_error','temporarily_unavailable','interaction_required','login_required','consent_required'].includes(error))
   throw new Error('Unexpected OAuth error.');
 return dest.href;
}
