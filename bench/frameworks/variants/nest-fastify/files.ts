import { Controller, Post, UploadedFile, UseInterceptors } from '@nestjs/common'
import {
  FileInterceptor,
  FileStreamInterceptor,
  type MultipartFileStream,
  type UploadedMultipartFile,
} from '@nestjs/platform-fastify/multipart'
import { Checksum } from '../../shared/checksum.js'
import { Refused } from '../../shared/errors.js'
import { UPLOAD_LIMIT } from '../../shared/limits.js'
import { Public } from '../nest/public.js'

const limits = { fileSize: UPLOAD_LIMIT, files: 1 }

@Public()
@Controller('files')
export class FileController {
  @Post()
  @UseInterceptors(FileInterceptor('file', { limits }))
  upload(@UploadedFile() file?: UploadedMultipartFile) {
    if (!file?.buffer) throw new Refused(400, 'There is no file')
    const sum = new Checksum()
    sum.add(file.buffer)
    return sum.of(file.originalname)
  }

  @Post('stream')
  @UseInterceptors(FileStreamInterceptor('file', { limits }))
  async stream(@UploadedFile() file?: MultipartFileStream) {
    if (!file) throw new Refused(400, 'There is no file')
    const sum = new Checksum()
    for await (const chunk of file.stream) sum.add(chunk)
    return sum.of(file.originalname)
  }
}
