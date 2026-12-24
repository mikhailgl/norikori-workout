import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
const require=createRequire(import.meta.url);
const {build}=require(process.env.ESBUILD_MODULE||'esbuild');
const [html,css]=await Promise.all([readFile('web/widget.html','utf8'),readFile('web/widget.css','utf8')]);
const output=await build({entryPoints:['web/src/entry.js'],bundle:true,format:'esm',minify:true,write:false,target:'es2022',legalComments:'inline'});
const script=output.outputFiles[0].text.replaceAll('</script','<\\/script');
await mkdir('dist',{recursive:true});
await writeFile('dist/workout-widget.html',html.replace('/* CSS */',()=>css).replace('/* SCRIPT */',()=>script),'utf8');
