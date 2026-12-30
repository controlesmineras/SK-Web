// These module-level tests supply an authenticated operator. Expiry is exercised in offline-session-policy.
const policy={check:()=>true,allows:()=>true,notice:()=>'',requireActive(){},signedIn(){},synced(){}};
module.exports={policy,entry:{createDeviceAccess:()=>({byToken:()=>null,refresh:async()=>{},forget(){},revokeToken:async()=>{}}),sessionPolicy:()=>policy,rejected:()=>false}};
