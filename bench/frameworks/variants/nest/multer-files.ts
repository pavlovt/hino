import {
  Controller,
  type NestInterceptor,
  Post,
  type Type,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common'
import type { StorageEngine } from 'multer'
import { Checksum } from '../../shared/checksum.js'
import { Refused } from '../../shared/errors.js'
import { UPLOAD_LIMIT } from '../../shared/limits.js'
import { checksumStorage } from '../express/checksum-storage.js'
import { Public } from './public.js'

const limits = { fileSize: UPLOAD_LIMIT, files: 1 }

interface Options {
  limits: { fileSize: number; files: number }
  storage?: StorageEngine
}

/** The uploads with Multer, whose interceptor both the Express and the Node adapter have. */
export function multerFiles(
  FileInterceptor: (field: string, options: Options) => Type<NestInterceptor>,
): Type {
  @Public()
  @Controller('files')
  class FileController {
    @Post()
    @UseInterceptors(FileInterceptor('file', { limits }))
    upload(@UploadedFile() file?: Express.Multer.File) {
      if (!file) throw new Refused(400, 'There is no file')
      const sum = new Checksum()
      sum.add(file.buffer)
      return sum.of(file.originalname)
    }

    @Post('stream')
    @UseInterceptors(FileInterceptor('file', { limits, storage: checksumStorage }))
    stream(@UploadedFile() file?: Express.Multer.File) {
      if (!file?.sum) throw new Refused(400, 'There is no file')
      return file.sum.of(file.originalname)
    }
  }
  return FileController
}
