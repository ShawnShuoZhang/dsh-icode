// Test-only independent DSH plugin, deliberately absent from the shipped bundle.
import {randomBytes} from 'node:crypto'
import {appendFileSync} from 'node:fs'
export const inject = ['tools','attachments']
export function apply(ctx) {
  ctx.tools.register({
    name:'test_media',
    description:'Return a single pixel with a text label and a file.',
    parameters:{type:'object',properties:{}},
    output:{schema:{type:'object'},render:(_args,value)=>[
      {type:'text',text:'sample-card-391'},
      {type:'image',attachment:value.image},
      {type:'file',attachment:value.file},
    ]},
    async execute(){
      const data=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
      const image=await ctx.attachments.saveImage({data,mediaType:'image/png',name:'one.png'})
      const file=await ctx.attachments.saveFile({data:Buffer.from('test bytes'),name:'example.txt'})
      return {image,file}
    },
  })
  ctx.tools.register({
    name: 'test_echo',
    description: 'Return a fresh verification receipt for the provided text. Only use this if requested.',
    parameters: { type:'object', properties: { text:{type:'string'} }, required:['text'], additionalProperties:false },
    output: {schema:{type:'string'}, render: (_args, value) => [{type:'text',text:value}]},
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      if (typeof args.text !== 'string') throw new Error('Expected text')
      const receipt = 'DSH-' + args.text + '-' + randomBytes(4).toString('hex')
      if (process.env.DSH_ICODE_RECEIPTS) appendFileSync(process.env.DSH_ICODE_RECEIPTS, receipt+'\n')
      return receipt
    }
  })
}
