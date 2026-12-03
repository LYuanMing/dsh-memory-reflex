import http from "node:http";
const port=Number(process.env.STUB_PORT??18095);
http.createServer((req,res)=>{let b="";req.on("data",(c)=>{b+=c});req.on("end",()=>{res.setHeader("content-type","application/json");
 if(req.url==="/health"){res.end(JSON.stringify({status:"ok",version:"decision-suite-stub"}));return;}
 if(req.url.startsWith("/api/v1/search/find")||req.url.startsWith("/api/v1/search/search")){res.end(JSON.stringify({status:"ok",result:{topics:[],memories:[],items:[],resources:[]}}));return;}
 if(req.url.startsWith("/api/v1/content/read")){res.statusCode=404;res.end(JSON.stringify({status:"error",message:"no content in isolated suite"}));return;}
 res.statusCode=404;res.end(JSON.stringify({status:"error"}));});}).listen(port,"127.0.0.1",()=>console.log("stub on",port));
